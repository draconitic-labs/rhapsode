// @ts-check
/**
 * Frames: the player is opened in a headless browser at stage size and photographed.
 *
 * Only frames that differ are photographed. The player reports, for any frame, the next frame
 * that will look different (`nextChange`), so a sentence held on screen for four seconds costs
 * one picture, not 120. Each picture is kept with the number of frames it stands for.
 *
 * The frames are shared between several pages. A frame is drawn from its time alone, so a page can
 * start anywhere; each takes the next stretch of the video when it has finished its last.
 */
import { writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { findBrowser } from '../config.js';

/**
 * @typedef {Object} Shot
 * @property {string} file
 * @property {number} frame  Index of the first frame this picture stands for.
 * @property {number} count  How many frames it stands for.
 */

/** The browser the frames are photographed in. */
export const launch = () =>
  chromium.launch({
    executablePath: findBrowser(),
    headless: true,
    args: [
      '--force-device-scale-factor=1',
      '--force-color-profile=srgb',
      '--hide-scrollbars',
      '--disable-lcd-text',
      '--font-render-hinting=none',
      '--run-all-compositor-stages-before-draw',
      '--disable-background-timer-throttling',
    ],
  });

/**
 * The film's plan and styles with everything they use inside them (player/pack.js).
 * @param {string} playerUrl
 * @param {{ width: number, height: number }} stage
 * @returns {Promise<{ plan: import('../types').Plan, styles: string }>}
 */
export async function packFilm(playerUrl, stage) {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: stage.width, height: stage.height } });
    await page.goto(playerUrl, { waitUntil: 'load' });
    return await page.evaluate(async () => {
      const player = /** @type {any} */ (window).rhapsode;
      await player.ready;
      return player.pack();
    });
  } finally {
    await browser.close();
  }
}

/**
 * @param {{ playerUrl: string, framesDir: string, stage: { width: number, height: number, fps: number }, duration: number,
 *           scale?: number, pages?: number,
 *           onProgress?: (done: number, total: number) => void, signal?: AbortSignal }} opts
 * @returns {Promise<{ shots: Shot[], total: number }>}
 */
export async function captureFrames(opts) {
  const { stage } = opts;
  const browser = await launch();
  try {
    // The stage is laid out at its own size and photographed larger or smaller: Chrome draws the
    // page again at the asked scale, so a 4K picture is sharp, not an enlargement.
    const clip = { x: 0, y: 0, width: stage.width, height: stage.height, scale: opts.scale ?? 1 };
    const total = Math.max(1, Math.ceil(opts.duration * stage.fps));
    const STRETCH = stage.fps * 20;
    const pages = Math.max(1, Math.min(opts.pages ?? Math.min(4, Math.ceil(cpus().length / 3)), Math.ceil(total / STRETCH)));
    /** @type {Shot[]} */
    const shots = [];
    let begun = 0;
    let done = 0;
    let failed = false;
    const worker = async () => {
      const page = await browser.newPage({ viewport: { width: stage.width, height: stage.height }, deviceScaleFactor: 1 });
      page.on('pageerror', (err) => console.error('player error:', err.message));
      await page.goto(opts.playerUrl, { waitUntil: 'load' });
      await page.evaluate(() => /** @type {any} */ (window).rhapsode.ready);
      const cdp = await page.context().newCDPSession(page);
      while (begun < total) {
        let frame = begun;
        const last = (begun = Math.min(total, begun + STRETCH));
        while (frame < last) {
          if (opts.signal?.aborted) throw new Error('Render cancelled.');
          if (failed) return;
          const next = await page.evaluate(
            ([f, end, fps]) => {
              const r = /** @type {any} */ (window).rhapsode;
              r.seek(f / fps);
              return r.nextChange(f, end);
            },
            [frame, last, stage.fps],
          );
          const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, ...(clip.scale === 1 ? {} : { clip }) });
          const file = path.join(opts.framesDir, String(frame).padStart(7, '0') + '.png');
          await writeFile(file, Buffer.from(data, 'base64'));
          shots.push({ file, frame, count: next - frame });
          done += next - frame;
          frame = next;
          opts.onProgress?.(done, total);
        }
      }
    };
    await Promise.all(
      Array.from({ length: pages }, () =>
        worker().catch((err) => {
          failed = true;
          throw err;
        }),
      ),
    );
    shots.sort((a, b) => a.frame - b.frame);
    return { shots, total };
  } finally {
    await browser.close();
  }
}

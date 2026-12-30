// @ts-check
/**
 * The studio, driven the way its owner would: open a file, make the video, play the preview.
 * Uses a headless browser and the Piper engine; skipped when Piper cannot run, or with
 * RHAPSODE_SKIP_RENDER=1. Takes about a minute the first time, less once the audio is cached.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const sample = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'sample.md');

// Settings for this run only: finished files go to a scratch folder, not to ~/Videos.
const cache = process.env.RHAPSODE_CACHE ?? path.join(process.env.HOME ?? '', '.cache', 'rhapsode');
const scratch = mkdtempSync(path.join(cache, 'test-studio-'));
process.env.RHAPSODE_CONFIG = path.join(scratch, 'config');
const { ensureDir, findBrowser } = await import('../src/config.js');
writeFileSync(path.join(ensureDir(process.env.RHAPSODE_CONFIG), 'config.json'), JSON.stringify({ outputDir: path.join(scratch, 'videos') }));

const { engineStatus, getEngine } = await import('../src/voice/engines.js');
const { startServer } = await import('../src/server/server.js');
const { chromium } = await import('playwright-core');

const piperReady = (() => {
  try {
    return engineStatus(getEngine('piper')).ok;
  } catch {
    return false;
  }
})();

test('open a file, make its video, and play the narrated preview', { skip: !piperReady || Boolean(process.env.RHAPSODE_SKIP_RENDER), timeout: 300_000 }, async () => {
  const server = await startServer();
  const browser = await chromium.launch({ executablePath: findBrowser(), headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1560, height: 980 } });
    /** @type {string[]} */
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto(`${server.url}/ui/#${encodeURIComponent(sample)}`);
    await page.waitForFunction(() => document.getElementById('total')?.textContent !== '0:00');
    assert.equal(await page.textContent('#title'), 'Damped motion in five minutes');
    assert.match((await page.textContent('#facts')) ?? '', /^1\d\d words, 1 equation, 1 figure, 1 table, 1 code block$/);

    await page.click('#tab-voice');
    await page.selectOption('#engine', 'piper');
    await page.click('#make');
    await page.waitForSelector('#job:not([hidden])');
    assert.equal(await page.isDisabled('#make'), true, 'a second video cannot be started while one is being made');
    await page.waitForSelector('#result:not([hidden])', { timeout: 240_000 });
    assert.match((await page.textContent('#result-text')) ?? '', /^Video ready, 1:2\d long\./);
    const video = path.join(scratch, 'videos', 'Damped motion in five minutes', 'Damped motion in five minutes.mp4');
    assert.ok(existsSync(video), 'the video is where the settings say');
    assert.ok(existsSync(video.replace(/\.mp4$/, '.m4a')) && existsSync(video.replace(/\.mp4$/, '.srt')));

    // The preview now runs on the narration.
    await page.waitForFunction(() => /^Narrated by Piper/.test(document.getElementById('narration')?.textContent ?? ''));
    await page.waitForFunction(() => /** @type {HTMLAudioElement} */ (document.getElementById('audio')).readyState >= 2);
    await page.click('#play');
    await page.waitForFunction(() => /** @type {HTMLAudioElement} */ (document.getElementById('audio')).currentTime > 1.2, null, { timeout: 15_000 });
    assert.notEqual(await page.textContent('#now'), '0:00');
    assert.match((await page.textContent('#saying')) ?? '', /\w/);
    await page.keyboard.press('Space');
    assert.equal(await page.evaluate(() => /** @type {HTMLAudioElement} */ (document.getElementById('audio')).paused), true);

    // The script moves the preview.
    const chapter = page.locator('#script > li.chapter').nth(1);
    await chapter.locator('.go').click();
    assert.equal(await page.textContent('#now'), await chapter.locator('time').textContent());
    assert.notEqual(await page.textContent('#now'), '0:00');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await server.close();
  }
});

test('open the example, inspect a figure, switch layout, and return to the document', async () => {
  const server = await startServer();
  const browser = await chromium.launch({ executablePath: findBrowser(), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(server.url + '/ui/');
    await page.locator('#open-sample:visible, #resume:visible').filter({hasText: 'Explore sample'}).first().click();
    await page.waitForSelector('#frame[data-drawn]');
    assert.equal(await page.textContent('#title'), 'How a spring settles');
    await page.click('#show-shots');
    await page.selectOption('#shot-filter', 'figure');
    const shot = page.locator('#shot-list button:visible');
    assert.equal(await shot.count(), 1);
    await shot.click();
    assert.equal(await shot.getAttribute('aria-current'), 'true');
    await page.click('#expand');
    assert.ok(await page.isHidden('#side'));
    await page.keyboard.press('Escape');
    assert.ok(await page.isVisible('#side'));
    await page.selectOption('#l-composition', 'scroll');
    await page.waitForFunction(() => !document.getElementById('stage').contentDocument?.querySelector('#stage.directed') && document.getElementById('stage').contentDocument?.querySelector('.scene'));
    await page.selectOption('#l-composition', 'scenes');
    await page.frameLocator('#stage').locator('#stage.directed .illustrated').waitFor({ state: 'attached' });
    await page.keyboard.press('Control+f');
    assert.ok(await page.isVisible('#script'));
  } finally {
    await browser.close();
    await server.close();
  }
});

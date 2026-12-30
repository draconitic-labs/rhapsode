// @ts-check
/**
 * Writes a theme's preview picture, the one the studio shows where a theme is chosen.
 *
 *   node tools/theme-previews.js [theme-id ...]
 *
 * With no ids, every theme that comes with Rhapsode. The picture is one frame of
 * the opening of the sample project, using the same layout as a new video. It is
 * written as `preview.jpg` in the theme's own folder, 640 by 360.
 */
import path from 'node:path';
import { chromium } from 'playwright-core';
import { CACHE_DIR, ROOT, ensureDir, findBrowser } from '../src/config.js';
import { listThemes } from '../src/direct/themes.js';
import { ffmpeg } from '../src/ffmpeg.js';
import * as pipeline from '../src/pipeline.js';
import { startServer } from '../src/server/server.js';

const asked = process.argv.slice(2);
const themes = listThemes().themes.filter((t) => (asked.length ? asked.includes(t.id) : !t.own));
const missing = asked.filter((id) => !themes.some((t) => t.id === id));
if (missing.length || !themes.length) {
  console.error(missing.length ? `No theme named ${missing.join(', ')}.` : 'No themes found.');
  process.exit(2);
}

const server = await startServer();
const browser = await chromium.launch({ executablePath: findBrowser(), headless: true, args: ['--force-device-scale-factor=1', '--hide-scrollbars', '--force-color-profile=srgb'] });
for (const theme of themes) {
  const doc = await pipeline.open(path.join(ROOT, 'examples', 'spring.md'), { reuseNarration: false, look: { theme: theme.id, chapterCards: true, composition: 'scenes', ramp: 'theme', under: 'facts' } });
  /** @type {any} */ (server).adopt(doc);
  const { stage, scenes } = doc.plan;
  const title = theme.id === 'marquee' ? scenes.find(s => s.kind === 'title' && s.role === 'chapter') : scenes[0];
  const page = await browser.newPage({ viewport: { width: stage.width, height: stage.height } });
  page.on('pageerror', (err) => console.error('player error:', err.message));
  await page.goto(`${server.url}/player/?plan=${encodeURIComponent(`/api/doc/${doc.key}/plan`)}`);
  await page.evaluate(() => /** @type {any} */ (window).rhapsode.ready);
  await page.evaluate((time) => /** @type {any} */ (window).rhapsode.seek(time), title.start + (title.end - title.start) * 0.66);
  // The full frame is kept in the cache and written over the next time.
  const frame = path.join(ensureDir(path.join(CACHE_DIR, 'theme-previews')), `${theme.id}.png`);
  await page.screenshot({ path: frame });
  await page.close();
  const out = path.join(theme.dir, 'preview.jpg');
  await ffmpeg(['-i', frame, '-vf', 'scale=640:360:flags=lanczos', '-q:v', '3', out]);
  console.log(out);
}
await browser.close();
await server.close();

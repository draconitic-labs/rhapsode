// @ts-check
/**
 * Still frames of a document, for checking the look without rendering a video.
 *
 *   node tools/stills.js <file.md> <out-dir> [t1,t2,... | every=<seconds>] [theme]
 *
 * With a theme's id, the stills are drawn in that theme whatever the settings say.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { findBrowser } from '../src/config.js';
import * as pipeline from '../src/pipeline.js';
import { startServer } from '../src/server/server.js';

const [file, outDir, spec = 'every=10', theme] = process.argv.slice(2);
if (!file || !outDir) {
  console.error('usage: node tools/stills.js <file.md> <out-dir> [t1,t2,... | every=<seconds>] [theme]');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });

const server = await startServer();
const doc = await pipeline.open(path.resolve(file), { look: theme ? { theme } : undefined });
/** @type {any} */ (server).adopt(doc);
const { stage, duration } = doc.plan;
const times = spec.startsWith('every=')
  ? Array.from({ length: Math.ceil(duration / Number(spec.slice(6))) }, (_, i) => i * Number(spec.slice(6)))
  : spec.split(',').map(Number);

const browser = await chromium.launch({ executablePath: findBrowser(), headless: true, args: ['--force-device-scale-factor=1', '--hide-scrollbars', '--force-color-profile=srgb'] });
const page = await browser.newPage({ viewport: { width: stage.width, height: stage.height } });
page.on('pageerror', (err) => console.error('player error:', err.message));
page.on('response', (res) => res.status() >= 400 && console.error(`${res.status()} ${res.url()}`));
await page.goto(`${server.url}/player/?plan=${encodeURIComponent(`/api/doc/${doc.key}/plan`)}`);
await page.evaluate(() => /** @type {any} */ (window).rhapsode.ready);
for (const t of times) {
  await page.evaluate((time) => /** @type {any} */ (window).rhapsode.seek(time), t);
  const name = `t${t.toFixed(1).padStart(7, '0')}.png`;
  await page.screenshot({ path: path.join(outDir, name) });
  console.log(name);
}
await browser.close();
await server.close();

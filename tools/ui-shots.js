// @ts-check
/**
 * Screenshots of every view of the studio in a headless browser, for checking the interface
 * without opening a window on the desktop. It only looks: nothing it presses changes a setting,
 * starts a job or opens a folder. Opening the document adds it to the recent files, so the list
 * of those is kept in a folder of its own.
 *
 *   node tools/ui-shots.js <out-dir> [file.md] [width] [height]
 */
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [outDir, file = 'tests/fixtures/sample.md', width = '1560', height = '980'] = process.argv.slice(2);
if (!outDir) {
  console.error('usage: node tools/ui-shots.js <out-dir> [file.md] [width] [height]');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
if (!process.env.RHAPSODE_CONFIG) {
  // A copy of the user's settings. Rhapsode reads this when its modules load, so they are loaded after.
  const own = path.join(process.env.HOME ?? '', '.config', 'rhapsode');
  process.env.RHAPSODE_CONFIG = path.resolve(outDir, 'settings');
  mkdirSync(process.env.RHAPSODE_CONFIG, { recursive: true });
  if (existsSync(own)) cpSync(own, process.env.RHAPSODE_CONFIG, { recursive: true, filter: (p) => !p.endsWith('.wav') });
}
const { findBrowser } = await import('../src/config.js');
const { startServer } = await import('../src/server/server.js');

const server = await startServer();
const browser = await chromium.launch({ executablePath: findBrowser(), headless: true, args: ['--force-device-scale-factor=1', '--hide-scrollbars'] });
const page = await browser.newPage({ viewport: { width: Number(width), height: Number(height) } });
page.on('pageerror', (err) => console.error('page error:', err.message));
page.on('console', (msg) => msg.type() === 'error' && console.error('console:', msg.text()));
page.on('response', (res) => res.status() >= 400 && console.error(`${res.status()} ${res.url()}`));
const shot = async (name) => {
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
  console.log(`${name}.png`);
};

// Library: the list, recent files, a search, files chosen, and browsing folders.
await page.goto(`${server.url}/ui/`);
await page.waitForFunction(() => document.querySelectorAll('#files tr').length > 0 || !document.getElementById('library-note')?.hidden, null, { timeout: 30000 });
await page.waitForTimeout(900);
await shot('01-library');
await page.fill('#query', 'read');
await page.waitForTimeout(400);
await page.locator('#files .c-pick input').nth(0).check();
await page.locator('#files .c-pick input').nth(1).check();
await shot('02-library-chosen');
await page.click('#chosen-clear');
await page.fill('#query', '');
await page.locator('#roots button', { hasText: 'Recent' }).click();
await shot('03-library-recent');
await page.locator('#roots button', { hasText: 'All files' }).click();
await page.click('#browse-open');
await page.waitForSelector('#browse:not([hidden])');
await shot('04-library-browse');
await page.click('#browse-close');

// The box for finding or doing anything.
await page.keyboard.press('Control+k');
await page.waitForSelector('#commands[open]');
await page.keyboard.type('vo');
await page.waitForTimeout(400);
await shot('05-commands');
await page.keyboard.press('Escape');

// The studio, on one document: the script, the timeline, and each of the settings.
await page.fill('#query', path.resolve(file));
await page.waitForFunction(() => document.querySelector('#files .c-name button')?.textContent?.startsWith('Open '));
await page.click('#files .c-name button');
await page.waitForFunction(() => !document.getElementById('studio')?.hidden && document.getElementById('total')?.textContent !== '0:00');
await page.waitForFunction(() => document.getElementById('frame')?.dataset.drawn === document.getElementById('frame')?.dataset.asked);
await page.waitForTimeout(900);
await shot('06-studio');
const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await page.locator('#score').boundingBox());
await page.mouse.click(box.x + box.width * 0.46, box.y + box.height * 0.7);
await page.mouse.move(box.x + box.width * 0.62, box.y + box.height * 0.7);
await shot('07-studio-timeline');
await page.click('#zoom-in');
await page.click('#zoom-in');
await page.mouse.move(10, 10);
await shot('08-studio-closer');
await page.click('#zoom-fit');
await page.hover('#script li:not(.chapter):not(.hold) >> nth=1');
await shot('09-studio-script');
await page.click('#script-chapters');
await shot('10-studio-chapters');
await page.click('#script-chapters');
await page.fill('#script-find', 'the');
await shot('11-studio-find');
await page.fill('#script-find', '');
if (await page.isVisible('#side-open')) await page.click('#side-open');
for (const [n, tab] of [[12, 'voice'], [13, 'reading'], [14, 'look'], [15, 'output']]) {
  await page.click(`#tab-${tab}`);
  if (tab === 'output') await page.waitForFunction(() => document.querySelectorAll('#o-encoder option').length > 1, null, { timeout: 30000 });
  await shot(`${n}-studio-${tab}`);
}

// Voices: what Automatic means, the usual engine, one that cannot run, comparing, and a new one.
await page.click('#nav [data-go="voices"]');
await page.waitForSelector('#engine-list button');
await page.waitForTimeout(1500);
await page.locator('#engine-list button', { hasText: 'Automatic' }).click();
await shot('16-voices-automatic');
await page.locator('#engine-list li:not(.rule) button').nth(2).click();
await shot('17-voices-engine');
const notReady = page.locator('#engine-list button:has(.no)').first();
if (await notReady.count()) {
  await notReady.click();
  await shot('18-voices-not-ready');
}
await page.locator('#engine-list button', { hasText: 'Compare voices' }).click();
await shot('19-voices-compare');
await page.click('#voices [data-add="batch"]');
await shot('20-voices-new');
await page.click('#lexicon-open-2');
await page.waitForSelector('#lexicon[open]');
await shot('21-pronunciations');
await page.click('#lex-close');

await page.click('#nav [data-go="videos"]');
await page.waitForFunction(() => document.querySelectorAll('#finished tr').length > 0 || !document.getElementById('finished-note')?.hidden);
await shot('22-videos');

await browser.close();
await server.close();

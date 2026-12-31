// @ts-check
/** The film as one web page: opened from the disk with no network, it draws what the stage draws. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { CACHE_DIR, ensureDir } from '../src/config.js';
import * as pipeline from '../src/pipeline.js';
import { launch, packFilm } from '../src/render/capture.js';
import { filmPage } from '../src/render/page.js';
import { startServer } from '../src/server/server.js';
import { same } from './apart.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const picture = path.join(here, 'fixtures', 'figure-regimes.svg');
const text = `# One page

A sentence with $x^2$ in it, and </script> in it too.

## A picture

![Three paths](${picture})

What the picture shows.

\`\`\`mermaid
flowchart LR
  A[First] --> B[Second]
\`\`\`

\`\`\`js
const less = a < b;
\`\`\`

The end.
`;

/** Silence, as long as the film. */
function silence(/** @type {number} */ seconds) {
  const rate = 8000, size = Math.ceil(seconds * rate);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + size, 4); head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate, 28); head.writeUInt16LE(1, 32); head.writeUInt16LE(8, 34);
  head.write('data', 36); head.writeUInt32LE(size, 40);
  return `data:audio/wav;base64,${Buffer.concat([head, Buffer.alloc(size, 128)]).toString('base64')}`;
}

let server, browser, doc, file, html;
before(async () => {
  const dir = mkdtempSync(path.join(ensureDir(CACHE_DIR), 'test-page-'));
  writeFileSync(path.join(dir, 'one.md'), text);
  doc = await pipeline.open(path.join(dir, 'one.md'));
  server = await startServer();
  /** @type {any} */ (server).adopt(doc);
  const player = await build({ entryPoints: [path.join(here, '..', 'player', 'page.js')], bundle: true, minify: true, format: 'iife', write: false });
  const pack = await packFilm(address(), doc.plan.stage);
  html = filmPage({ pack, script: doc.script, timeline: doc.timeline, sound: silence(doc.plan.duration), player: player.outputFiles[0].text, look: readFileSync(path.join(here, '..', 'player', 'page.css'), 'utf8') });
  file = path.join(dir, 'one.html');
  writeFileSync(file, html);
  browser = await launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});
const address = () => `${server.url}/player/?plan=${encodeURIComponent(`/api/doc/${doc.key}/plan`)}`;

test('it holds nothing of the computer it was made on, and asks the network for nothing', async () => {
  assert.ok(!html.includes(path.dirname(doc.file)) && !html.includes(here), 'no local path');
  const page = await (await browser.newContext({ offline: true })).newPage();
  const asked = [];
  page.on('request', (r) => /^(file|data|blob):/.test(r.url()) || asked.push(r.url()));
  page.on('pageerror', (err) => assert.fail(err.message));
  await page.goto(pathToFileURL(file).href);
  await page.waitForSelector('.live');
  await page.click('.picture');
  await page.waitForFunction(() => /** @type {any} */ (document.querySelector('audio')).currentTime > 0.5);
  assert.deepEqual(asked, []);
  await page.context().close();
});

test('every moment is drawn as the stage draws it', async () => {
  const stage = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await stage.goto(address());
  await stage.evaluate(() => /** @type {any} */ (window).rhapsode.ready);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 + 52 } });
  await page.goto(pathToFileURL(file).href);
  await page.waitForSelector('.live');
  await page.addStyleTag({ content: '.start { visibility: hidden }' });
  const clip = { x: 0, y: 0, width: 1920, height: 1080 };
  for (const scene of doc.plan.scenes) {
    for (const t of [scene.start + 0.3, (scene.start + scene.end) / 2, scene.end - 0.1]) {
      const [a, b] = await Promise.all([stage, page].map(async (p) => {
        await p.evaluate((time) => /** @type {any} */ (window).rhapsode.seek(time), t);
        return p.screenshot({ clip });
      }));
      await same(stage, a, b, `page at ${t.toFixed(2)} s`);
    }
  }
  await Promise.all([stage.close(), page.close()]);
});

test('without scripts it still has the voice and the words', async () => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(pathToFileURL(file).href);
  assert.ok(await page.locator('audio').isVisible());
  for (const words of ['What the picture shows.', 'Figure: Three paths', 'const less = a < b;']) assert.ok(await page.getByText(words, { exact: true }).isVisible(), words);
  assert.equal(await page.locator('.picture').isVisible(), false);
  await context.close();
});

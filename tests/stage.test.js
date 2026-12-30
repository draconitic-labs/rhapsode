// @ts-check
/** The stage in a real browser: nothing runs off it, long blocks are shown to their end, and any moment can be drawn on its own. */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { CACHE_DIR, ensureDir, findBrowser } from '../src/config.js';
import * as pipeline from '../src/pipeline.js';
import { startServer } from '../src/server/server.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const picture = path.join(here, 'fixtures', 'figure-regimes.svg');
const listing = Array.from({ length: 34 }, (_, i) => `line_${i + 1} = ${i}`).join('\n');
const text = `# Wide things

An equation far too wide for the column:

$$ y(t) = c_1 e^{-t}\\cos(2t) + c_2 e^{-t}\\sin(2t) + \\frac{1}{4}t^2 e^{3t} - \\frac{3}{8} t e^{3t} + \\frac{7}{32}e^{3t} + \\frac{1}{5}\\cos(4t) - \\frac{2}{5}\\sin(4t) + \\frac{1}{2}t^3 - \\frac{3}{4}t^2 + \\frac{9}{8}t - \\frac{15}{16} $$

| Enzyme | Substrate | Product | Cofactor | Location | Regulation | Reaction type |
|---|---|---|---|---|---|---|
| Glyceraldehyde-3-phosphate dehydrogenase | Glyceraldehyde 3-phosphate | 1,3-Bisphosphoglycerate | NAD⁺ | Cytosol | Inhibited by NADH | Oxidoreductase |

\`\`\`python
def a_function_with_a_long_signature(first_argument, second_argument, third_argument, fourth_argument=None, fifth_argument=None):
\`\`\`

\`\`\`python
${listing}
\`\`\`

![[${picture}]]

*A caption for the picture. It has two sentences.*

What the picture shows is described here, in a paragraph that is read beside it.

The end.
`;

let server, browser, page, doc;
before(async () => {
  const file = path.join(mkdtempSync(path.join(ensureDir(CACHE_DIR), 'test-stage-')), 'wide.md');
  writeFileSync(file, text);
  doc = await pipeline.open(file);
  server = await startServer();
  /** @type {any} */ (server).adopt(doc);
  browser = await chromium.launch({ executablePath: findBrowser(), headless: true, args: ['--force-device-scale-factor=1', '--hide-scrollbars'] });
  page = await open();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function open(shown = doc) {
  const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  p.on('pageerror', (err) => assert.fail(err.message));
  await p.goto(`${server.url}/player/?plan=${encodeURIComponent(`/api/doc/${shown.key}/plan`)}`);
  await p.evaluate(() => /** @type {any} */ (window).rhapsode.ready);
  return p;
}
const seek = (p, t) => p.evaluate((time) => /** @type {any} */ (window).rhapsode.seek(time), t);

test('equations, tables and listings stay on the stage', async () => {
  const items = doc.plan.scenes.flatMap((s) => (s.kind === 'title' ? [] : s.items));
  for (const kind of ['math', 'table', 'code']) {
    for (const item of items.filter((i) => i.kind === kind)) {
      await seek(page, item.parts[0].start + 0.6);
      const worst = await page.evaluate((u) => {
        const block = document.querySelector(`[data-u="${CSS.escape(u)}"]`)?.closest('.b-math, .b-table, .b-code');
        const edges = [...(block?.querySelectorAll('.base, td, th, code') ?? [])].map((n) => {
          const range = document.createRange();
          range.selectNodeContents(n);
          return range.getBoundingClientRect().right;
        });
        return Math.max(...edges);
      }, item.parts[0].u);
      assert.ok(worst > 300 && worst <= 1890, `a ${kind} block reaches ${Math.round(worst)} px`);
    }
  }
});

test('a listing longer than the screen is moved through to its last line', async () => {
  const item = doc.plan.scenes.flatMap((s) => s.items ?? []).filter((i) => i.kind === 'code')[1];
  const at = async (t) => {
    await seek(page, t);
    return page.evaluate((u) => {
      const r = document.querySelector(`.b-code[data-u="${CSS.escape(u)}"]`).getBoundingClientRect();
      return { top: r.top, bottom: r.bottom };
    }, item.parts[0].u);
  };
  const first = await at(item.parts[0].start + 0.8);
  const last = await at(item.parts[0].end - 0.1);
  assert.ok(first.top > 100 && first.bottom > 1080, `it begins at its first line: ${JSON.stringify(first)}`);
  assert.ok(last.bottom < 1000, `its last line has been shown: ${JSON.stringify(last)}`);
});

test('a figure stands alone, then beside the text about it, whole at both times', async () => {
  const scene = doc.plan.scenes.find((s) => s.kind === 'figure');
  const box = async (t) => {
    await seek(page, t);
    return page.evaluate(() => {
      const r = [...document.querySelectorAll('.scene.figure .pin img')].find((n) => n.getBoundingClientRect().width)?.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
    });
  };
  const alone = await box(scene.start + 1.5);
  const beside = await box(scene.items[1].parts[0].start + 1.5);
  assert.ok(alone.width > 1000 && beside.width < alone.width * 0.8, `${alone.width} px, then ${beside.width} px`);
  assert.ok(beside.right <= 1100, 'it clears the text column');
  for (const b of [alone, beside]) assert.ok(b.left >= 0 && b.right <= 1920 && b.top >= 100 && b.bottom <= 1010, JSON.stringify(b));
});

test('any moment is drawn the same whether reached from the start or jumped to', async () => {
  const other = await open();
  const times = [1.3, 9.2, 31.7, 44.1, 60.4, doc.plan.duration - 2].filter((t) => t < doc.plan.duration);
  for (const t of times) await seek(page, t);
  for (const t of [...times].reverse()) {
    await seek(page, t);
    await seek(other, t);
    const [a, b] = [await page.screenshot(), await other.screenshot()];
    assert.ok(a.equals(b), `the frame at ${t} s differs`);
  }
  await other.close();
});

test('every theme draws a moment the same whether it was walked to or jumped to', async () => {
  // A theme is a stylesheet, and what moves on its stage still comes from the time alone:
  // a card arriving, an equation and a diagram being built, a block held while it is talked about.
  const file = path.join(mkdtempSync(path.join(ensureDir(CACHE_DIR), 'test-stage-')), 'themes.md');
  const lines = ['# Themes', '', '## Part 1. One', '', '*See also: [[Another note|L02]]*', '', 'A sentence with a **bold term** in it. And a second one.', '', '$$ a x^2 + b x + c = 0 $$', '', 'Where the symbols are named.', '', '> A quoted line, read aloud.', '', '```mermaid', 'flowchart TD', '  A[Start here] --> B{Is it zero?}', '  B -- yes --> C[Stop]', '  B -- no --> D[Go on with y_c and e^(rt)]', '```', '', '## Part 2. Two', '', 'The last sentence.', ''];
  writeFileSync(file, lines.join('\n'));
  for (const theme of ['nocturne', 'folio', 'drafting', 'marquee']) {
    const shown = await pipeline.open(file, { look: { theme } });
    /** @type {any} */ (server).adopt(shown);
    assert.equal(shown.plan.look.theme, theme);
    const { scenes } = shown.plan;
    const first = (kind) => scenes.flatMap((s) => (s.kind === 'title' ? [] : s.items)).find((i) => i.kind === kind).parts[0];
    const card = scenes.filter((s) => s.kind === 'title' && s.role === 'chapter')[1];
    const times = [1.1, first('math').start + 0.9, first('math').end + 1.2, first('diagram').start + 1.7, card.start + 0.7, shown.plan.duration - 0.8];
    const [walked, jumped] = [await open(shown), await open(shown)];
    assert.equal(await walked.evaluate(() => getComputedStyle(document.getElementById('stage')).getPropertyValue('--ground').trim() !== ''), true);
    for (const t of times) {
      for (const back of [0.5, 0.3, 0.1, 0]) await seek(walked, t - back);
      await seek(jumped, 0);
      await seek(jumped, t);
      const [a, b] = [await walked.screenshot(), await jumped.screenshot()];
      assert.ok(a.equals(b), `${theme}: the frame at ${t.toFixed(1)} s differs`);
    }
    await walked.close();
    await jumped.close();
  }
});

test('text that has been scrolled to is drawn as it is when jumped to', async () => {
  // Frames are drawn by several pages, each from its own moment on, so what came before must not show.
  const file = path.join(mkdtempSync(path.join(ensureDir(CACHE_DIR), 'test-stage-')), 'prose.md');
  writeFileSync(file, `# Prose\n\n${Array.from({ length: 14 }, (_, i) => `Paragraph ${i + 1} is here so that the column has to move. It has a second sentence, which is a little longer than the first one was.`).join('\n\n')}\n`);
  const prose = await pipeline.open(file);
  /** @type {any} */ (server).adopt(prose);
  const [walked, jumped] = [await open(prose), await open(prose)];
  /** The largest difference of any channel of any pixel. */
  const apart = (a, b) =>
    jumped.evaluate(
      async (shots) => {
        const [x, y] = await Promise.all(
          shots.map(async (data) => {
            const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
            const g = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
            g.drawImage(bitmap, 0, 0);
            return g.getImageData(0, 0, bitmap.width, bitmap.height).data;
          }),
        );
        let most = 0;
        for (let i = 0; i < x.length; i++) most = Math.max(most, Math.abs(x[i] - y[i]));
        return most;
      },
      [a.toString('base64'), b.toString('base64')],
    );
  const starts = prose.timeline.cues.map((c) => c.start);
  for (const start of starts.slice(12, 22)) {
    for (let f = 0; f < 24; f += 3) {
      await seek(walked, start - 0.3 + f / 15);
      await walked.screenshot();
    }
    const t = start + 1.4;
    await seek(walked, t);
    await seek(jumped, 0);
    await seek(jumped, t);
    const most = await apart(await walked.screenshot(), await jumped.screenshot());
    assert.ok(most <= 12, `at ${t.toFixed(1)} s a pixel differs by ${most}`);
  }
  await walked.close();
  await jumped.close();
});

test('composed shots reuse labelled curves, keep labels visible, and respect table values', async () => {
  const sample = await pipeline.open(path.resolve(here, '../examples/spring.md'));
  server.adopt(sample);
  const view = await open(sample);
  try {
    const list = sample.plan.scenes.find(s => s.items?.some(i => i.kind === 'list'));
    const figure = sample.plan.scenes.find(s => s.kind === 'figure');
    const math = sample.plan.scenes.find(s => s.items?.some(i => i.kind === 'math'));
    const at = list.start + 1;
    await seek(view, at);
    assert.equal(await view.locator('.illustrated .trace path').count(), 3);
    const offset = await view.locator('.trace path').first().evaluate(n => Number(n.style.strokeDashoffset));
    assert.ok(offset > 0 && offset < 1);
    const frame = await view.screenshot();
    await seek(view, figure.start + 0.4);
    assert.ok(await view.locator('.plot-base').isVisible());
    await seek(view, math.start + 0.6);
    const opacity = await view.locator('.b-math .piece').evaluateAll(nodes => nodes.map(n => Number(getComputedStyle(n).opacity)));
    assert.ok(opacity.length > 1 && opacity.every(n => n >= 0.5));
    const pairs = await view.locator('.paired').evaluateAll(nodes => nodes.map(n => [n.textContent, getComputedStyle(n).color]));
    assert.deepEqual(pairs.slice(0, 3).map(([name]) => name), ['m', 'c', 'k']);
    assert.equal(new Set(pairs.map(([, color]) => color)).size, 3);
    assert.deepEqual(pairs.slice(0, 3), pairs.slice(3));
    await seek(view, at);
    assert.ok(frame.equals(await view.screenshot()));
    assert.deepEqual(await view.locator('.quantity').evaluateAll(cells => cells.map(c => Number(c.style.getPropertyValue('--extent')))), [0.1, 0.5, 1]);
  } finally {
    await view.close();
  }
});

// @ts-check
/** Whether two screenshots show the same picture. */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * How many pixels differ by more than `step` of 255, and by how much the worst one does.
 * @param {import('playwright-core').Page} page  Any open page: the browser reads the pictures.
 */
const apart = (page, /** @type {Buffer} */ a, /** @type {Buffer} */ b, /** @type {number} */ step) =>
  page.evaluate(
    async ([shots, step]) => {
      const [x, y] = await Promise.all(
        /** @type {string[]} */ (shots).map(async (data) => {
          const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
          const g = /** @type {OffscreenCanvasRenderingContext2D} */ (new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d'));
          g.drawImage(bitmap, 0, 0);
          return g.getImageData(0, 0, bitmap.width, bitmap.height).data;
        }),
      );
      let most = 0, many = 0;
      for (let i = 0; i < x.length; i += 4) {
        const d = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2]));
        if (d > /** @type {number} */ (step)) many++;
        most = Math.max(most, d);
      }
      return { most, many };
    },
    /** @type {const} */ ([[a.toString('base64'), b.toString('base64')], step]),
  );

/** Chrome on a Mac may set a letter a fraction of a pixel to one side the second time it draws it: about 100 pixels each. */
const LETTERS = process.platform === 'darwin' ? 300 : 0;

/** Two drawings of one moment: rounding may differ by `step`, nothing else. */
export async function same(page, a, b, what, step = 2) {
  if (a.equals(b)) return;
  const { most, many } = await apart(page, a, b, step);
  if (many <= LETTERS) return;
  if (process.env.DIFFERENT) {
    mkdirSync(process.env.DIFFERENT, { recursive: true });
    const name = path.join(process.env.DIFFERENT, what.replace(/[^\w.]+/g, '-'));
    writeFileSync(`${name}-1.png`, a);
    writeFileSync(`${name}-2.png`, b);
  }
  assert.fail(`${what}: ${many} pixels differ, by up to ${most}`);
}

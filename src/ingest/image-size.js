// @ts-check
/**
 * The shape of a picture, read from the first bytes of its file, so that the plan can decide how
 * much of the stage it needs before anything is drawn.
 */
import { closeSync, openSync, readSync } from 'node:fs';

/**
 * Width divided by height, or undefined when the file does not say.
 * @param {string} file
 * @returns {number | undefined}
 */
export function aspectOf(file) {
  let data;
  try {
    const fd = openSync(file, 'r');
    data = Buffer.alloc(65536);
    data = data.subarray(0, readSync(fd, data, 0, data.length, 0));
    closeSync(fd);
  } catch {
    return undefined;
  }
  const size = /\.svg$/i.test(file) ? svg(data.toString('utf8')) : bitmap(data);
  if (!size) return undefined;
  const [w, h] = size;
  return w > 0 && h > 0 ? Math.round((w / h) * 1000) / 1000 : undefined;
}

/** @returns {[number, number] | null} */
function svg(text) {
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0] ?? '';
  const attr = (name) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(tag)?.[1] ?? '';
  const length = (v) => (/^\s*[\d.]+\s*(px|pt|mm|cm|in)?\s*$/.test(v) ? parseFloat(v) : 0);
  const box = attr('viewBox').trim().split(/[\s,]+/).map(Number);
  if (box.length === 4 && box[2] > 0 && box[3] > 0) return [box[2], box[3]];
  const w = length(attr('width'));
  const h = length(attr('height'));
  return w && h ? [w, h] : null;
}

/** @returns {[number, number] | null} */
function bitmap(/** @type {Buffer} */ d) {
  const ascii = (at, n) => d.toString('latin1', at, at + n);
  if (d.length > 24 && ascii(1, 3) === 'PNG') return [d.readUInt32BE(16), d.readUInt32BE(20)];
  if (d.length > 10 && ascii(0, 3) === 'GIF') return [d.readUInt16LE(6), d.readUInt16LE(8)];
  if (d.length > 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    if (ascii(12, 4) === 'VP8X') return [1 + d.readUIntLE(24, 3), 1 + d.readUIntLE(27, 3)];
    if (ascii(12, 4) === 'VP8 ') return [d.readUInt16LE(26) & 0x3fff, d.readUInt16LE(28) & 0x3fff];
    if (ascii(12, 4) === 'VP8L') {
      const bits = d.readUInt32LE(21);
      return [1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff)];
    }
    return null;
  }
  if (d.length > 4 && d[0] === 0xff && d[1] === 0xd8) {
    // JPEG: step over segments to the frame header.
    let at = 2;
    while (at + 9 < d.length && d[at] === 0xff) {
      const marker = d[at + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [d.readUInt16BE(at + 7), d.readUInt16BE(at + 5)];
      at += 2 + d.readUInt16BE(at + 2);
    }
  }
  return null;
}

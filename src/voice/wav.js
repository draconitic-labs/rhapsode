// @ts-check
/**
 * WAV files: read any common PCM or float layout to mono floats, and write 16-bit mono as a
 * stream, so a long narration never sits in memory whole.
 */
import { closeSync, openSync, readFileSync, writeSync } from 'node:fs';

/**
 * @param {string} file
 * @returns {{ sampleRate: number, samples: Float32Array }}
 */
export function readWav(file) {
  const buf = readFileSync(file);
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error(`${file} is not a WAV file`);
  }
  let format = 1;
  let channels = 1;
  let sampleRate = 0;
  let bits = 16;
  let dataStart = -1;
  let dataBytes = 0;
  for (let pos = 12; pos + 8 <= buf.length; ) {
    const id = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    if (id === 'fmt ') {
      format = buf.readUInt16LE(pos + 8);
      channels = buf.readUInt16LE(pos + 10);
      sampleRate = buf.readUInt32LE(pos + 12);
      bits = buf.readUInt16LE(pos + 22);
      if (format === 0xfffe) format = buf.readUInt16LE(pos + 32); // extensible: real format in the sub-format
    } else if (id === 'data') {
      dataStart = pos + 8;
      // Streamed files may leave the size as 0 or 0xFFFFFFFF.
      dataBytes = size === 0 || size === 0xffffffff ? buf.length - dataStart : Math.min(size, buf.length - dataStart);
      break;
    }
    pos += 8 + size + (size % 2);
  }
  if (dataStart < 0 || !sampleRate) throw new Error(`${file} has no audio data`);

  const bytes = bits / 8;
  const frames = Math.floor(dataBytes / (bytes * channels));
  const samples = new Float32Array(frames);
  const read =
    format === 3 && bits === 32 ? (o) => buf.readFloatLE(o)
    : format === 3 && bits === 64 ? (o) => buf.readDoubleLE(o)
    : bits === 16 ? (o) => buf.readInt16LE(o) / 32768
    : bits === 24 ? (o) => buf.readIntLE(o, 3) / 8388608
    : bits === 32 ? (o) => buf.readInt32LE(o) / 2147483648
    : bits === 8 ? (o) => (buf.readUInt8(o) - 128) / 128
    : null;
  if (!read) throw new Error(`${file}: unsupported WAV format ${format}, ${bits} bit`);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += read(dataStart + (i * channels + c) * bytes);
    samples[i] = sum / channels;
  }
  return { sampleRate, samples };
}

/**
 * Cuts silence from both ends, keeping a short margin so consonants are not clipped.
 * @param {Float32Array} samples
 * @param {number} sampleRate
 */
export function trimSilence(samples, sampleRate, threshold = 0.004, leadSec = 0.02, tailSec = 0.06) {
  let first = 0;
  let last = samples.length - 1;
  while (first < samples.length && Math.abs(samples[first]) < threshold) first++;
  while (last > first && Math.abs(samples[last]) < threshold) last--;
  if (first >= samples.length) return samples.subarray(0, 0);
  const from = Math.max(0, first - Math.round(leadSec * sampleRate));
  const to = Math.min(samples.length, last + 1 + Math.round(tailSec * sampleRate));
  return samples.subarray(from, to);
}

/** Appends mono audio to a 16-bit WAV file as it arrives. */
export class WavWriter {
  constructor(file, sampleRate) {
    this.file = file;
    this.sampleRate = sampleRate;
    this.frames = 0;
    this.fd = openSync(file, 'w');
    writeSync(this.fd, Buffer.alloc(44));
  }

  /** Seconds written so far. */
  get seconds() {
    return this.frames / this.sampleRate;
  }

  /** Writes samples with a few milliseconds of fade at each end, so joins do not click. */
  write(/** @type {Float32Array} */ samples) {
    const n = samples.length;
    const fade = Math.min(Math.round(0.004 * this.sampleRate), n >> 1);
    const out = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) {
      let v = samples[i];
      if (i < fade) v *= i / fade;
      else if (i >= n - fade) v *= (n - 1 - i) / fade;
      out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), i * 2);
    }
    writeSync(this.fd, out);
    this.frames += n;
  }

  silence(seconds) {
    const n = Math.round(seconds * this.sampleRate);
    if (n <= 0) return;
    writeSync(this.fd, Buffer.alloc(n * 2));
    this.frames += n;
  }

  close() {
    const header = Buffer.alloc(44);
    const dataBytes = this.frames * 2;
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + dataBytes, 4);
    header.write('WAVEfmt ', 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(this.sampleRate, 24);
    header.writeUInt32LE(this.sampleRate * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(dataBytes, 40);
    writeSync(this.fd, header, 0, 44, 0);
    closeSync(this.fd);
  }
}

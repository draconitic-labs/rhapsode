// @ts-check
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { CACHE_DIR, ensureDir } from '../src/config.js';
import { WavWriter, readWav, trimSilence } from '../src/voice/wav.js';

test('audio written in pieces reads back with the same length and level', async () => {
  const dir = mkdtempSync(path.join(ensureDir(CACHE_DIR), 'test-wav-'));
  const file = path.join(dir, 'tone.wav');
  const rate = 22050;
  const tone = Float32Array.from({ length: rate }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 220 * i) / rate));

  const writer = new WavWriter(file, rate);
  writer.write(tone);
  writer.silence(0.5);
  writer.write(tone);
  assert.ok(Math.abs(writer.seconds - 2.5) < 0.001);
  await writer.close();

  const back = readWav(file);
  assert.equal(back.sampleRate, rate);
  assert.equal(back.samples.length, Math.round(2.5 * rate));
  const peak = back.samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(peak > 0.49 && peak < 0.51);
  assert.equal(back.samples[Math.round(1.25 * rate)], 0);
});

test('silence around speech is trimmed, keeping a short margin', () => {
  const rate = 1000;
  const samples = new Float32Array(3000);
  samples.fill(0.3, 1000, 2000);
  const cut = trimSilence(samples, rate);
  assert.equal(cut.length, 1000 + 20 + 60);
  assert.equal(trimSilence(new Float32Array(500), rate).length, 0);
});

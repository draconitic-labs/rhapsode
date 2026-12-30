// @ts-check
/**
 * The whole way through, without a voice: frames are drawn in a headless browser and encoded.
 * Takes about half a minute. Set RHAPSODE_SKIP_RENDER=1 to leave it out.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CACHE_DIR, ensureDir } from '../src/config.js';
import { exec, probe } from '../src/ffmpeg.js';
import * as pipeline from '../src/pipeline.js';
import { concatList, render, renderAudio } from '../src/render/render.js';
import { WavWriter } from '../src/voice/wav.js';
import { startServer } from '../src/server/server.js';

const sample = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'sample.md');

test('a silent render has every frame, its chapters, and a true black background', { skip: Boolean(process.env.RHAPSODE_SKIP_RENDER), timeout: 240_000 }, async () => {
  const outputDir = mkdtempSync(path.join(ensureDir(CACHE_DIR), 'test-render-'));
  const server = await startServer();
  try {
    const opened = await pipeline.open(sample, { reuseNarration: false });
    // Ending a third of the way into a frame, as a narration may: that frame is in the video too.
    opened.plan.duration = Math.floor(opened.plan.duration * 30) / 30 + 0.012;
    /** @type {any} */ (server).adopt(opened);
    const result = await render(opened, { baseUrl: server.url, outputDir });

    assert.equal(result.voiced, false);
    assert.equal(result.frames, result.expectedFrames);
    assert.ok(result.pictures < result.expectedFrames, 'held frames are drawn once');
    assert.ok(Math.abs(result.duration - opened.plan.duration) < 0.05);

    const info = await probe(result.video);
    const video = info.streams.find((s) => s.codec_type === 'video');
    assert.equal(`${video.width}x${video.height}`, '1920x1080');
    assert.equal(video.pix_fmt, 'yuv420p');
    assert.equal(video.color_space, 'bt709');
    assert.equal(video.color_transfer, 'bt709');
    assert.equal(video.color_primaries, 'bt709');
    assert.equal(info.chapters.length, opened.plan.chapters.length);

    // A corner of a frame in the middle of the video, read back as RGB: every value is zero.
    const { stdout } = await exec('ffmpeg', ['-v', 'error', '-ss', String(result.duration / 2), '-i', result.video, '-frames:v', '1', '-vf', 'crop=48:48:8:8,format=rgb24', '-f', 'rawvideo', '-'], {});
    assert.equal(stdout.length, 48 * 48 * 3);
    assert.ok([...stdout].every((c) => c === '\0'), 'the background is exactly black');
  } finally {
    await server.close();
  }
});

test('same-title exports remain separate, and a failed re-encode preserves the completed file', async () => {
  const root = mkdtempSync(path.join(ensureDir(CACHE_DIR), 'test-export-'));
  const make = async (name) => {
    const file = path.join(root, name);
    writeFileSync(file, '# Shared title\n\n' + name);
    const doc = await pipeline.open(file);
    const audio = path.join(doc.workDir, 'test.wav');
    const wav = new WavWriter(audio, 16000);
    wav.silence(1);
    wav.close();
    doc.timeline = { ...doc.timeline, mode: 'voiced', audio };
    return doc;
  };
  const first = await make('one.md');
  const second = await make('two.md');
  const opts = { outputDir: root };
  const a = await renderAudio(first, opts);
  const b = await renderAudio(second, opts);
  assert.notEqual(a.folder, b.folder);
  const marker = path.join(a.folder, '.rhapsode-source');
  unlinkSync(marker); // A pre-audit export has its original cache record only.
  assert.equal((await renderAudio(first, opts)).folder, a.folder);
  const good = readFileSync(a.audio);
  await assert.rejects(renderAudio({ ...first, timeline: { ...first.timeline, audio: path.join(root, 'absent.wav') } }, opts));
  assert.deepEqual(readFileSync(a.audio), good);
  assert.ok(existsSync(b.audio));
  assert.deepEqual(readdirSync(a.folder).filter((f) => f.startsWith('.')), ['.rhapsode-source']);

  writeFileSync(path.join(first.workDir, 'timeline.json'), JSON.stringify(first.timeline));
  assert.equal((await pipeline.open(first.file)).timeline.mode, 'voiced');
  assert.equal((await pipeline.open(first.file, { reuseNarration: false })).timeline.mode, 'draft');
  assert.equal((await pipeline.open(first.file)).timeline.mode, 'voiced');
});

test('a silent Studio draft leaves an existing export alone even with cached narration', { skip: Boolean(process.env.RHAPSODE_SKIP_RENDER) }, async () => {
  const outputDir = mkdtempSync(path.join(ensureDir(CACHE_DIR), 'test-draft-'));
  const file = path.join(outputDir, 'scene.md');
  writeFileSync(file, '# Scene');
  const opened = await pipeline.open(file);
  opened.timeline = { ...opened.timeline, mode: 'voiced', audio: path.join(outputDir, 'must-not-be-opened.wav') };
  const server = await startServer();
  try {
    /** @type {any} */ (server).adopt(opened);
    const main = path.join(ensureDir(path.join(outputDir, 'Scene')), 'Scene.mp4');
    writeFileSync(main, 'original');
    const result = await render(opened, { baseUrl: server.url, outputDir, silent: true });
    assert.equal(result.folder, path.join(outputDir, 'Scene — Silent draft'));
    assert.equal(readFileSync(main, 'utf8'), 'original');
    assert.equal(result.voiced, false);
    assert.equal(result.captions, null);
    assert.equal((await probe(result.video)).streams.some(s => s.codec_type === 'audio'), false);
    assert.ok(existsSync(path.join(opened.workDir, 'render-draft.json')));
    assert.ok(!existsSync(path.join(opened.workDir, 'render.json')));
  } finally {
    await server.close();
  }
});

test('the image sequence preserves every distinct frame and exact holds at 30 and 60 fps', async () => {
  const root = mkdtempSync(path.join(ensureDir(CACHE_DIR), "test-clock-"));
  for (const fps of [30, 60]) {
    const expected = [];
    const shots = [];
    for (let i = 1; i <= fps; i++) {
      const file = path.join(root, `frame '${i}.pgm`);
      writeFileSync(file, Buffer.concat([Buffer.from('P5\n16 16\n255\n'), Buffer.alloc(256, i)]));
      const count = i % 10 ? 1 : 7;
      shots.push({ file, frame: expected.length, count });
      expected.push(...Array(count).fill(i));
    }
    const list = path.join(root, 'frames.ffconcat');
    writeFileSync(list, concatList(shots, fps));
    const { stdout } = await exec('ffmpeg', ['-v', 'error', '-safe', '0', '-f', 'concat', '-i', list, '-vf', `fps=${fps}`, '-frames:v', String(expected.length), '-f', 'rawvideo', '-']);
    assert.deepEqual(Array.from({ length: stdout.length / 256 }, (_, i) => stdout.charCodeAt(i * 256)), expected);
  }
});

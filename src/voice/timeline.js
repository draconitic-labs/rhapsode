// @ts-check
/**
 * Stage 3, voice: a `Script` becomes a `Timeline`, the time at which each utterance is said.
 *
 * A draft timeline is estimated from the length of the text, so a document can be watched
 * seconds after it is opened. A voiced timeline is measured from the audio an engine produced:
 * each utterance is synthesised once, cached by its text and voice, and laid end to end with the
 * script's pauses. The narration's own length is the only clock from here on.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { CACHE_DIR, ensureDir } from '../config.js';
import { ffmpeg, normaliseLoudness } from '../ffmpeg.js';
import { applyLexicon, lexiconFor } from '../speech/lexicon.js';
import { chooseEngine, getEngine, pickVoice, synthesize, isOwn } from './engines.js';
import { TAIL_SEC, draftTimeline, round } from './draft.js';
import { WavWriter, readWav, trimSilence } from './wav.js';

export { draftTimeline };

/** @typedef {import('../types').Script} Script */
/** @typedef {import('../types').Timeline} Timeline */
/** @typedef {import('../types').Cue} Cue */

/**
 * @param {Script} script
 * @param {{ engine: string, voice?: string, speed?: number, loudness?: number, workDir: string,
 *           onProgress?: (stage: string, done: number, total: number) => void, signal?: AbortSignal }} opts
 * @returns {Promise<Timeline>}
 */
export async function voiceTimeline(script, opts) {
  const engine = getEngine(opts.engine);
  const voice = pickVoice(engine, opts.voice);
  const speed = opts.speed ?? 1;
  const lexicon = lexiconFor(engine.lexicon ? path.resolve(engine.dir, engine.lexicon) : '');
  const cacheDir = ensureDir(path.join(CACHE_DIR, 'audio', engine.id));

  // What each utterance sends to the engine, and where its audio is kept.
  /** @type {Map<string, { key: string, text: string, out: string }>} */
  const wanted = new Map();
  /** @type {Map<string, string>} */
  const fileOf = new Map();
  for (const u of script.utterances) {
    if (u.kind !== 'speech') continue;
    const text = applyLexicon(u.spoken, lexicon);
    const key = audioKey(engine, voice.id, speed, text);
    const out = path.join(cacheDir, key + '.wav');
    fileOf.set(u.id, out);
    if (!existsSync(out)) wanted.set(key, { key, text, out });
  }

  const total = new Set(fileOf.values()).size;
  const cached = total - wanted.size;
  opts.onProgress?.('voice', cached, total);
  if (wanted.size) {
    await makeSpeech(
      engine,
      { voice, speed, items: [...wanted.values()] },
      { signal: opts.signal, onProgress: (done) => opts.onProgress?.('voice', cached + done, total) },
    );
  }

  // Lay the audio end to end. Cue times come from the samples actually written.
  ensureDir(opts.workDir);
  const firstFile = fileOf.values().next().value;
  if (!firstFile) throw new Error('This document has nothing to say: no text was found to read.');
  const first = readWav(firstFile);
  const run = randomUUID();
  const raw = path.join(opts.workDir, `raw-${run}.wav`);
  const part = path.join(opts.workDir, `narration-${run}.wav`);
  const audio = path.join(opts.workDir, 'narration.wav');
  /** @type {Cue[]} */
  const cues = [];
  const writer = new WavWriter(raw, first.sampleRate);
  try {
    try {
      for (const u of script.utterances) {
        const start = writer.seconds;
        if (u.kind === 'hold') {
          writer.silence(u.holdSec ?? 0);
        } else {
          const file = /** @type {string} */ (fileOf.get(u.id));
          const wav = file === firstFile ? first : readWav(file);
          if (wav.sampleRate !== writer.sampleRate) throw new Error(`${engine.name} returned mixed sample rates (${wav.sampleRate} and ${writer.sampleRate} Hz).`);
          const speech = trimSilence(wav.samples, wav.sampleRate);
          if (!speech.length) throw new Error(`${engine.name} returned silence for: "${u.spoken.slice(0, 80)}"`);
          writer.write(speech);
        }
        cues.push({ utteranceId: u.id, blockId: u.blockId, start: round(start), end: round(writer.seconds) });
        writer.silence(u.pauseSec);
      }
      writer.silence(TAIL_SEC);
    } finally {
      writer.close();
    }
    opts.onProgress?.('loudness', 0, 1);
    await normaliseLoudness(raw, part, { target: opts.loudness ?? -16, signal: opts.signal });
    await rename(part, audio);
  } finally {
    await Promise.all([rm(raw, { force: true }), rm(part, { force: true })]);
  }
  const duration = writer.seconds;
  opts.onProgress?.('loudness', 1, 1);

  return { version: 1, mode: 'voiced', audioVersion: run, engine: { id: engine.id, voice: voice.id, speed }, audio, duration: round(duration), cues };
}

/**
 * Use native pace control or retime the normal recording before measuring its cues.
 * @param {import('./engines.js').Engine} engine
 * @param {import('../types').SynthJob} job
 * @param {{ signal?: AbortSignal, onProgress?: (done: number, total: number) => void }} opts
 */
async function makeSpeech(engine, job, opts) {
  if (!Number.isFinite(job.speed) || job.speed <= 0) throw new Error('Pace must be a positive number.');
  if (engine.pace !== 'atempo' || job.speed === 1) return synthesize(engine, job, opts);

  if (job.speed < 0.5 || job.speed > 100) throw new Error('This engine supports a pace from 0.5 to 100.');
  const normal = job.items.map(({ text, out }) => {
    const key = audioKey(engine, job.voice.id, 1, text);
    return { key, text, out: path.join(path.dirname(out), key + '.wav') };
  });
  const missing = normal.filter((item) => !existsSync(item.out));
  const count = job.items.length;
  const report = (steps) => opts.onProgress?.(Math.floor(steps * count / (missing.length + count)), count);
  if (missing.length) await synthesize(engine, { ...job, speed: 1, items: missing }, { signal: opts.signal, onProgress: report });
  for (const [i, item] of job.items.entries()) {
    const part = item.out + '.' + randomUUID() + '.wav';
    try {
      await ffmpeg(['-i', normal[i].out, '-af', `atempo=${job.speed}`, '-c:a', 'pcm_f32le', part], { signal: opts.signal });
      await rename(part, item.out);
    } finally {
      await rm(part, { force: true });
    }
    report(missing.length + i + 1);
  }
}

/** The name the audio of one text is kept under: everything that decides how it sounds. */
function audioKey(/** @type {import('./engines.js').Engine} */ engine, voiceId, speed, text) {
  // A studio engine keeps its folder id when the user changes its program or speech server.
  const backend = isOwn(engine) ? { kind: engine.kind, command: engine.command, cwd: engine.cwd,
    input: engine.input, env: engine.env, baseUrl: engine.baseUrl, model: engine.model,
    voicesFrom: engine.voicesFrom, voicePath: engine.voices?.find((v) => v.id === voiceId)?.path } : undefined;
  return createHash('sha256')
    .update(JSON.stringify({ engine: engine.id, voice: voiceId, speed, options: engine.options ?? {}, pace: speed === 1 ? undefined : engine.pace, backend, text }))
    .digest('hex')
    .slice(0, 24);
}

/**
 * Which sentences of a script a voice has already spoken, so the studio can show what a narration
 * would still have to make.
 * @param {Script} script
 * @param {{ engine: string, voice?: string, speed?: number }} opts
 * @returns {{ engine: string, voice: string, ready: Record<string, boolean>, done: number, total: number }}
 */
export function spokenAlready(script, opts) {
  const engine = chooseEngine(opts.engine);
  const voice = pickVoice(engine, opts.voice);
  const lexicon = lexiconFor(engine.lexicon ? path.resolve(engine.dir, engine.lexicon) : '');
  /** @type {Record<string, boolean>} */
  const ready = {};
  for (const u of script.utterances) {
    if (u.kind !== 'speech') continue;
    ready[u.id] = existsSync(path.join(CACHE_DIR, 'audio', engine.id, audioKey(engine, voice.id, opts.speed ?? 1, applyLexicon(u.spoken, lexicon)) + '.wav'));
  }
  const all = Object.values(ready);
  return { engine: engine.id, voice: voice.id, ready, done: all.filter(Boolean).length, total: all.length };
}

/**
 * Speaks one piece of text, for hearing a voice before a whole file is narrated. The audio is
 * kept in the same cache, under the same name, as a narration would keep it, so a sentence
 * heard here is not spoken again later.
 * @param {{ engine: string, voice?: string, speed?: number, text: string, signal?: AbortSignal }} opts
 * @returns {Promise<{ engine: string, voice: string, file: string, name: string, seconds: number, tookSec: number, cached: boolean }>}
 */
export async function speakSample(opts) {
  const engine = chooseEngine(opts.engine);
  const voice = pickVoice(engine, opts.voice);
  const speed = opts.speed ?? 1;
  const text = applyLexicon(opts.text, lexiconFor(engine.lexicon ? path.resolve(engine.dir, engine.lexicon) : ''));
  if (!/[\p{L}\p{N}]/u.test(text)) throw new Error('There is nothing to say in that text.');
  const key = audioKey(engine, voice.id, speed, text);
  const file = path.join(ensureDir(path.join(CACHE_DIR, 'audio', engine.id)), key + '.wav');
  const cached = existsSync(file);
  const started = Date.now();
  if (!cached) await makeSpeech(engine, { voice, speed, items: [{ key, text, out: file }] }, { signal: opts.signal });
  const wav = readWav(file);
  return { engine: engine.id, voice: voice.id, file, name: key + '.wav', seconds: round(wav.samples.length / wav.sampleRate), tookSec: round((Date.now() - started) / 1000), cached };
}

// Records the narration of a sample film: node web/record.mjs web/films/<name> [voice] [theme]
// RHAPSODE_KOKORO is the folder with the model. Writes voice.m4a and film.json beside the Markdown.
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ffmpeg, normaliseLoudness } from '../src/ffmpeg.js';
import { ingest } from '../src/ingest/markdown.js';
import { buildScript } from '../src/speech/script.js';
import { TAIL_SEC } from '../src/voice/draft.js';
import { RATE, openVoice } from '../src/voice/kokoro/node.js';
import { WavWriter } from '../src/voice/wav.js';

const [dir, voice = 'af_heart', theme = 'nocturne'] = process.argv.slice(2);
const file = readdirSync(dir).find((f) => f.endsWith('.md'));
const script = await buildScript(await ingest(path.resolve(dir, file)), { reading: { equations: 'read', tables: 'read', code: 'show', figures: 'show', quotes: 'read', references: 'card', pauses: 1, holds: 1, omitSections: [] } });
const say = await openVoice(process.env.RHAPSODE_KOKORO);
const raw = path.join(tmpdir(), `rhapsode-${process.pid}.wav`);
const wav = new WavWriter(raw, RATE);
const lengths = [], pauses = [];
for (const u of script.utterances) {
  const samples = u.kind === 'speech' ? await say(u.spoken, voice) : new Float32Array(Math.round((u.holdSec ?? 0) * RATE));
  wav.write(samples);
  wav.silence(u.pauseSec);
  lengths.push(samples.length / RATE);
  pauses.push(Math.round(u.pauseSec * RATE) / RATE);
  if (u.kind === 'speech') console.log(`${(samples.length / RATE).toFixed(2).padStart(6)}  ${u.spoken}`);
}
wav.silence(TAIL_SEC);
wav.close();
await normaliseLoudness(raw, raw.replace('.wav', '-even.wav'), { target: -18 });
await ffmpeg(['-i', raw.replace('.wav', '-even.wav'), '-c:a', 'aac', '-b:a', '72k', '-movflags', '+faststart', path.join(dir, 'voice.m4a')]);
writeFileSync(path.join(dir, 'film.json'), JSON.stringify({ file, voice, theme, sound: 'voice.m4a', lengths: lengths.map((n) => Math.round(n * 1e4) / 1e4), pauses }));
console.log(`${(lengths.reduce((a, b) => a + b, 0) + pauses.reduce((a, b) => a + b, 0)).toFixed(1)} s, ${statSync(path.join(dir, 'voice.m4a')).size} bytes`);

// Rhapsode's own voice: Kokoro 82M on the processor, with nothing to install.
//
//   node engine.mjs <job.json>
//
// The model (Apache-2.0) is fetched from Hugging Face the first time and kept in options.model.
// docs/ENGINES.md describes the job file and what is printed.
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { RATE, openVoice } from '../../src/voice/kokoro/node.js';
import { WavWriter } from '../../src/voice/wav.js';

const FROM = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/';
const job = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const dir = job.options.model.replace(/^~(?=\/|$)/, os.homedir());
const voice = job.voice.id;

async function have(file) {
  const to = path.join(dir, file);
  if (existsSync(to)) return;
  mkdirSync(path.dirname(to), { recursive: true });
  const res = await fetch(FROM + file);
  if (!res.ok) throw new Error(`${file} could not be fetched (${res.status}).`);
  const part = `${to}.${process.pid}.part`;
  try {
    await pipeline(Readable.fromWeb(res.body), createWriteStream(part));
    renameSync(part, to);
  } finally {
    rmSync(part, { force: true });
  }
}

const done = (item) => console.log(JSON.stringify({ done: item.key }));
const todo = job.items.filter((item) => !existsSync(item.out) || done(item));
if (todo.length) {
  if (!existsSync(path.join(dir, 'onnx', 'model.onnx'))) await have('onnx/model_quantized.onnx');
  await have(`voices/${voice}.bin`);
  const say = await openVoice(dir);
  for (const item of todo) {
    const part = `${item.out}.${process.pid}.part.wav`;
    const wav = new WavWriter(part, RATE);
    wav.write(await say(item.text, voice, job.speed ?? 1));
    wav.close();
    renameSync(part, item.out);
    done(item);
  }
}

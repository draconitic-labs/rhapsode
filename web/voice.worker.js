// @ts-check
/** The voice, on its own thread: words in, sound out. The model is fetched once and kept. */
import * as ort from 'onnxruntime-web/wasm';
import { makeG2p } from '../src/voice/kokoro/g2p.js';
import { makeGuess } from '../src/voice/kokoro/guess.js';
import { speak } from '../src/voice/kokoro/speak.js';
import { trimSilence } from '../src/voice/wav.js';

const HOME = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/';
const SHELF = 'rhapsode-voice-1';
const LOST = 'The voice could not be downloaded. Press play to try again.';

/** @type {any} */
let session = null;
/** @type {Record<string, Float32Array>} */
const styles = {};
/** @type {Record<string, (text: string) => string>} */
const readers = {};
let guess;

/** A file from the shelf, or fetched with its progress reported and put there. */
async function kept(/** @type {string} */ url, /** @type {(done: number, total: number) => void} */ onProgress = () => {}) {
  const shelf = await caches.open(SHELF).catch(() => null);
  const hit = await shelf?.match(url);
  if (hit) return hit.arrayBuffer();
  const res = await fetch(url, { credentials: 'omit' }).catch(() => null);
  if (!res?.ok || !res.body) throw new Error(LOST);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let done = 0;
  for (;;) {
    const { value, done: end } = await reader.read().catch(() => {
      throw new Error(LOST);
    });
    if (end) break;
    chunks.push(value);
    done += value.length;
    onProgress(done, total);
  }
  const blob = new Blob(chunks);
  // A full disk or a private window keeps nothing; the voice still works this once.
  await shelf?.put(url, new Response(blob)).catch(() => {});
  return blob.arrayBuffer();
}

async function load(/** @type {{ base: string }} */ { base }) {
  ort.env.wasm.wasmPaths = base + 'ort/';
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1)) : 1;
  const model = await kept(HOME + 'onnx/model_quantized.onnx', (done, total) => postMessage({ type: 'fetching', done, total: total || 92361116 }));
  postMessage({ type: 'opening' });
  session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  const [bin, index] = await Promise.all([fetch(base + 'voice/guess.bin').then((r) => r.arrayBuffer()), fetch(base + 'voice/guess.json').then((r) => r.json())]);
  guess = makeGuess(bin, index);
}

/** @type {Promise<void> | null} */
let loading = null;
let base = '';

async function reader(/** @type {boolean} */ british) {
  const which = british ? 'gb' : 'us';
  readers[which] ??= makeG2p({ ...(await fetch(`${base}voice/words-${which}.json`).then((r) => r.json())), british, guess });
  return readers[which];
}

/** @type {Promise<unknown>} */
let turn = Promise.resolve();
self.onmessage = ({ data }) => {
  turn = turn.then(async () => {
    try {
      if (data.type === 'load') {
        base = data.base;
        loading ??= load(data);
        await loading;
        postMessage({ type: 'ready', threads: ort.env.wasm.numThreads });
      } else if (data.type === 'say') {
        await loading;
        const british = data.voice.startsWith('b');
        styles[data.voice] ??= new Float32Array(await kept(`${HOME}voices/${data.voice}.bin`));
        const phonemes = (await reader(british))(data.text);
        const raw = await speak({ Tensor: ort.Tensor, session, style: styles[data.voice], phonemes, speed: data.speed ?? 1 });
        const samples = Float32Array.from(trimSilence(raw, 24000));
        postMessage({ type: 'said', id: data.id, job: data.job, samples }, { transfer: [samples.buffer] });
      }
    } catch (err) {
      if (data.type === 'load') loading = null;
      postMessage({ type: 'failed', of: data.type, id: data.id, job: data.job, message: err instanceof Error ? err.message : String(err) });
    }
  });
};

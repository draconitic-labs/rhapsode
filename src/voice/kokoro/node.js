// @ts-check
/** The Kokoro voice in Node, with nothing else installed: words in, samples out. */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../../config.js';
import { trimSilence } from '../wav.js';
import { makeG2p } from './g2p.js';
import { makeGuess } from './guess.js';
import { RATE, speak } from './speak.js';

export { RATE };

// ONNX Runtime keeps a device id and reports its use to its makers unless told not to before it loads.
process.env.ORT_DISABLE_TELEMETRY = '1';
const ort = await import('onnxruntime-node');

const DATA = path.join(ROOT, 'voices', 'kokoro');
const floats = (/** @type {string} */ file) => {
  const b = readFileSync(file);
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
};

/**
 * @param {string} dir  Holds `onnx/model.onnx` or `onnx/model_quantized.onnx`, and `voices/<id>.bin`.
 * @returns {Promise<(text: string, voiceId: string, speed?: number) => Promise<Float32Array>>}
 */
export async function openVoice(dir) {
  const model = ['model.onnx', 'model_quantized.onnx'].map((f) => path.join(dir, 'onnx', f)).find((f) => existsSync(f));
  if (!model) throw new Error(`There is no voice model in ${dir}.`);
  const session = await ort.InferenceSession.create(model, { executionProviders: (process.env.RHAPSODE_ON ?? 'cpu').split(',') });
  const bin = readFileSync(path.join(DATA, 'guess.bin'));
  const guess = makeGuess(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length), JSON.parse(readFileSync(path.join(DATA, 'guess.json'), 'utf8')));
  /** @type {Record<string, any>} */
  const kept = {};
  return async (text, voiceId, speed = 1) => {
    const british = voiceId.startsWith('b');
    const words = `words-${british ? 'gb' : 'us'}`;
    const phonemes = (kept[words] ??= makeG2p({ ...JSON.parse(readFileSync(path.join(DATA, `${words}.json`), 'utf8')), british, guess }))(text);
    const style = (kept[voiceId] ??= floats(path.join(dir, 'voices', `${voiceId}.bin`)));
    return trimSilence(await speak({ Tensor: ort.Tensor, session: /** @type {any} */ (session), style, phonemes, speed }), RATE);
  };
}

// @ts-check
/** Thin wrappers around the ffmpeg and ffprobe programs. */
import { spawn } from 'node:child_process';
import { cardEnv } from './gpu.js';

/**
 * Runs a program and returns what it printed.
 * @param {string} program
 * @param {string[]} args
 * @param {{ signal?: AbortSignal, onStderr?: (text: string) => void }} [opts]
 * @returns {Promise<{ stdout: string, stderr: string }>}
 */
export function exec(program, args, opts = {}) {
  return new Promise((resolve, reject) => {
    // Graphics-card encoders load the driver's libraries; the rest of ffmpeg ignores this.
    const child = spawn(program, args, { signal: opts.signal, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...cardEnv().env } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => {
      stderr = (stderr + c).slice(-20000);
      opts.onStderr?.(String(c));
    });
    child.on('error', (err) => reject(new Error(`Could not start ${program}: ${err.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${program} exited with ${code}:\n${stderr.trim().split('\n').slice(-12).join('\n')}`));
    });
  });
}

export const ffmpeg = (args, opts) => exec('ffmpeg', ['-hide_banner', '-nostdin', '-y', ...args], opts);

/** Stream and container facts for a media file. */
export async function probe(file) {
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-show_chapters', '-of', 'json', file]);
  return JSON.parse(stdout);
}

/**
 * Brings speech to a steady loudness (EBU R128, two passes so the gain is one fixed value and
 * nothing pumps) and writes 48 kHz mono.
 * @param {string} input
 * @param {string} output
 * @param {{ target?: number, truePeak?: number, signal?: AbortSignal }} [opts]
 */
export async function normaliseLoudness(input, output, { target = -16, truePeak = -1.5, signal } = {}) {
  const measure = await ffmpeg(
    ['-i', input, '-af', `loudnorm=I=${target}:TP=${truePeak}:LRA=11:print_format=json`, '-f', 'null', '-'],
    { signal },
  );
  const json = /\{[^{}]*"input_i"[^{}]*\}/.exec(measure.stderr)?.[0];
  if (!json) throw new Error('Could not measure loudness: ffmpeg printed no loudnorm report.');
  const m = JSON.parse(json);
  const filter =
    `loudnorm=I=${target}:TP=${truePeak}:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}` +
    `:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
  await ffmpeg(['-i', input, '-af', filter, '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', output], { signal });
  return { measuredLufs: Number(m.input_i) };
}

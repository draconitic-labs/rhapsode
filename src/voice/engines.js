// @ts-check
/**
 * Voice engines. An engine is a folder with an `engine.json`; adding a folder adds a voice
 * engine, with no change to Rhapsode. docs/ENGINES.md describes the file.
 *
 * Every kind does one job: given a list of { text, out }, leave a WAV file at each `out`.
 */
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CONFIG_DIR, ROOT, ensureDir, expand } from '../config.js';
import { cardEnv } from '../gpu.js';

/** @typedef {import('../types').EngineManifest} EngineManifest */
/** @typedef {import('../types').VoiceInfo} VoiceInfo */
/** @typedef {import('../types').SynthJob} SynthJob */
/** @typedef {(done: number, total: number) => void} Progress */
/** @typedef {EngineManifest & { dir: string }} Engine */

/** Engines that come with Rhapsode, and the user's. */
const BUILT_IN = path.join(ROOT, 'engines');
export const OWN_ENGINES = path.join(CONFIG_DIR, 'engines');
const ENGINE_DIRS = [BUILT_IN, OWN_ENGINES];

/**
 * Every engine with an `engine.json`. An engine in the user's folder replaces a built-in one of
 * the same name.
 * @returns {Engine[]}
 */
export function listEngines() {
  /** @type {Map<string, Engine>} */
  const found = new Map();
  for (const base of ENGINE_DIRS) {
    if (!existsSync(base)) continue;
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      const file = path.join(base, entry.name, 'engine.json');
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (!existsSync(file)) continue;
      try {
        const manifest = JSON.parse(readFileSync(file, 'utf8'));
        found.set(entry.name, { ...manifest, id: entry.name, dir: path.join(base, entry.name) });
      } catch (err) {
        console.error(`Skipping engine ${entry.name}: ${/** @type {Error} */ (err).message}`);
      }
    }
  }
  return [...found.values()];
}

/** @returns {Engine} */
export function getEngine(id) {
  const engines = listEngines();
  const engine = engines.find((e) => e.id === id);
  if (!engine) throw new Error(`No voice engine named "${id}". Installed: ${engines.map((e) => e.id).join(', ') || 'none'}.`);
  return engine;
}

/** @returns {VoiceInfo[]} */
export function listVoices(/** @type {Engine} */ engine) {
  const voices = [...(engine.voices ?? [])];
  if (engine.voicesFrom?.glob) {
    const pattern = expand(engine.voicesFrom.glob);
    const dir = path.dirname(pattern);
    const [prefix, suffix] = path.basename(pattern).split('*');
    if (existsSync(dir)) {
      for (const name of readdirSync(dir).sort()) {
        if (!name.startsWith(prefix) || !name.endsWith(suffix ?? '')) continue;
        const id = name.slice(prefix.length, name.length - (suffix ?? '').length);
        voices.push({ id, name: id, path: path.join(dir, name) });
      }
    }
  }
  return voices;
}

/** Whether `auto` may use the engine: one with no rank is only used when it is named. */
const mayBeChosen = (/** @type {Engine} */ e) => (e.rank ?? 0) > 0;

/**
 * The engine to narrate with. `auto` is the best one that can run here: engines say how good they
 * sound with `rank` in `engine.json`, so a graphics-card model is used while the card works and
 * the next best takes over when it does not. Naming an engine uses that one, ready or not, so a
 * mistake is an error the user sees and not a quieter voice.
 * @returns {Engine}
 */
export function chooseEngine(wanted = 'auto') {
  if (wanted && wanted !== 'auto') return getEngine(wanted);
  const ready = listEngines()
    .filter((e) => mayBeChosen(e) && engineStatus(e).ok)
    .sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0));
  if (ready.length) return ready[0];
  const all = listEngines();
  const why = all.map((e) => `${e.name}: ${engineStatus(e).reason ?? 'not ready'}`).join('; ');
  throw new Error(all.length ? `No voice engine can run here. ${why}` : 'No voice engine is installed.');
}

/**
 * Engines that `auto` would rather have used than `chosen`, each with why it could not. Shown to
 * the user, so that a lesser voice is never used without anyone being told.
 * @returns {{ name: string, reason: string }[]}
 */
export function passedOver(/** @type {Engine} */ chosen) {
  return listEngines()
    .filter((e) => mayBeChosen(e) && (e.rank ?? 0) > (chosen.rank ?? 0))
    .map((e) => ({ name: e.name, status: engineStatus(e) }))
    .filter((e) => !e.status.ok)
    .map((e) => ({ name: e.name, reason: e.status.reason ?? 'not ready' }));
}

/** The voice to use when the user has not chosen one. */
export function pickVoice(/** @type {Engine} */ engine, wanted = '') {
  const voices = listVoices(engine);
  const voice = voices.find((v) => v.id === wanted) ?? voices.find((v) => v.id === engine.defaultVoice) ?? voices[0];
  if (!voice && engine.kind === 'http-openai') return { id: '', name: 'Set by the server' };
  if (!voice) throw new Error(`Engine "${engine.id}" has no voices. ${engine.voicesFrom ? `Looked in ${engine.voicesFrom.glob}.` : ''}`);
  return voice;
}

function selectedCards(engine) {
  const { cards } = graphicsCards();
  const pins = engine.cards ?? (engine.env?.CUDA_VISIBLE_DEVICES ?? '').split(',').filter(Boolean);
  if (pins === 'all' || !pins.length) return cards;
  return pins.flatMap((pin) => cards.filter((c) => String(c.index) === pin || c.uuid.startsWith(pin)));
}

/**
 * Whether the engine can run here, and why not when it cannot.
 * @returns {{ ok: boolean, reason?: string }}
 */
export function engineStatus(/** @type {Engine} */ engine) {
  for (const need of engine.requires ?? []) {
    const p = expand(need).replaceAll('{engineDir}', engine.dir);
    const found = p.includes('/') || path.isAbsolute(p) ? existsSync(p) : onPath(p);
    if (!found) return { ok: false, reason: `Missing: ${need}` };
  }
  if (engine.kind !== 'http-openai' && !listVoices(engine).length) return { ok: false, reason: engine.voicesFrom?.glob ? `No voices found at ${engine.voicesFrom.glob}` : 'No voices found' };
  if (engine.memoryMiB) {
    const largest = Math.max(0, ...selectedCards(engine).map((c) => c.memoryMiB));
    const gb = (mib) => `${(mib / 1024).toFixed(1).replace(/\.0$/, '')} GB`;
    if (largest < engine.memoryMiB) return { ok: false, reason: largest ? `Needs ${gb(engine.memoryMiB)} of graphics memory; the largest card it may use has ${gb(largest)}` : `Needs ${gb(engine.memoryMiB)} of graphics memory; no card was found` };
  }
  if (engine.kind === 'http-openai') {
    const earlier = checks.get(engine.id);
    if (earlier && Date.now() - earlier.at < 2000) return earlier.status;
    let answers = false;
    try {
      answers = serverAnswers(engine);
    } catch {} // not an address
    const status = answers ? { ok: true } : { ok: false, reason: `No server is answering at ${engine.baseUrl}. Start it, then come back` };
    checks.set(engine.id, { at: Date.now(), status });
    if (!answers || !engine.check?.length) return status;
    checks.delete(engine.id);
  }
  if (engine.check?.length) {
    // The engine's own test that it can run, such as asking the graphics driver for its cards.
    const earlier = checks.get(engine.id);
    if (earlier && Date.now() - earlier.at < 30_000) return earlier.status;
    const [program, ...args] = engine.check.map((a) => expand(a).replaceAll('{engineDir}', engine.dir));
    const run = spawnSync(program, args, { encoding: 'utf8', timeout: 8000, env: { ...process.env, ...cardEnv().env } });
    const said = (run.stderr || run.stdout || run.error?.message || '').trim().split('\n')[0];
    const status = run.status === 0 ? { ok: true } : { ok: false, reason: `Its check failed${said ? `: ${said}` : ''}` };
    checks.set(engine.id, { at: Date.now(), status });
    return status;
  }
  return { ok: true };
}

/**
 * Whether anything is listening at a speech server's address. Asked in a process of its own, because
 * every other test of an engine answers at once and this one has to wait for a connection.
 */
function serverAnswers(/** @type {Engine} */ engine) {
  const { hostname, port, protocol } = new URL(String(engine.baseUrl));
  const ask = `const s = require('net').connect({ host: ${JSON.stringify(hostname)}, port: ${Number(port) || (protocol === 'https:' ? 443 : 80)} });
    s.setTimeout(700, () => process.exit(1)).on('error', () => process.exit(1)).on('connect', () => process.exit(0));`;
  return spawnSync(process.execPath, ['-e', ask], { timeout: 3000 }).status === 0;
}

/** Results of engines' `check` commands, kept for half a minute. @type {Map<string, { at: number, status: { ok: boolean, reason?: string } }>} */
const checks = new Map();

// ───────────────────────────── Adding and changing engines ─────────────────────────────

/** True when the engine is in the user's folder, where the studio may change it. */
export const isOwn = (/** @type {Engine} */ engine) => engine.dir.startsWith(OWN_ENGINES + path.sep);

/** The `engine.json` of an engine as written, without the fields the loader adds. */
export function manifestOf(/** @type {Engine} */ engine) {
  const { id, dir, ...manifest } = engine;
  return manifest;
}

const KINDS = ['command', 'batch', 'http-openai'];
const isStrings = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isRecord = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/**
 * Checks an `engine.json` the studio wants to save. Returns the manifest with only known fields,
 * or throws a message that says what to correct.
 * @returns {Omit<EngineManifest, 'id'>}
 */
export function checkManifest(/** @type {any} */ m) {
  const fail = (message) => {
    throw new Error(message);
  };
  if (!isRecord(m)) fail('An engine is described by a JSON object.');
  const name = String(m.name ?? '').trim();
  if (!name) fail('Give the engine a name.');
  if (!KINDS.includes(m.kind)) fail(`The kind must be one of: ${KINDS.join(', ')}.`);
  /** @type {any} */
  const out = { name, kind: m.kind };
  if (m.description) out.description = String(m.description).trim();

  if (m.kind === 'http-openai') {
    if (!/^https?:\/\/[^\s/]+/.test(String(m.baseUrl ?? ''))) fail('Give the address of the server, such as http://127.0.0.1:8880.');
    out.baseUrl = String(m.baseUrl).trim().replace(/\/+$/, '');
    if (m.model) out.model = String(m.model).trim();
    if (m.headers !== undefined) {
      if (!isRecord(m.headers)) fail('"headers" must be an object of names and values.');
      out.headers = m.headers;
    }
  } else {
    if (!isStrings(m.command) || !m.command.length || !m.command[0].trim()) fail('Give the program to run and its arguments.');
    out.command = m.command;
    if (m.kind === 'command') {
      out.input = m.input === 'arg' ? 'arg' : 'stdin';
      if (!m.command.some((a) => a.includes('{out}'))) fail('The command must say where the sound file goes: put {out} among its arguments.');
      if (out.input === 'arg' && !m.command.some((a) => a.includes('{text}'))) fail('With the text given as an argument, put {text} among the arguments.');
    } else if (!m.command.some((a) => a.includes('{job}'))) fail('A worker is given its job file as {job}: put {job} among the arguments.');
    if (m.cwd) out.cwd = String(m.cwd).trim();
  }

  if (m.voices !== undefined) {
    if (!Array.isArray(m.voices) || !m.voices.every((v) => isRecord(v) && String(v.id ?? '').trim())) fail('Each voice needs an id.');
    out.voices = m.voices.map((v) => ({ ...v, id: String(v.id).trim(), name: String(v.name ?? v.id).trim() }));
  }
  if (m.voicesFrom?.glob) {
    const glob = String(m.voicesFrom.glob).trim();
    if ((path.basename(glob).match(/\*/g) ?? []).length !== 1) fail('The pattern for voice files needs one * in the file name, such as ~/voices/*.onnx.');
    out.voicesFrom = { glob };
  }
  if (m.kind !== 'http-openai' && !out.voices?.length && !out.voicesFrom) fail('Name at least one voice, or give a pattern that finds voice files.');
  if (m.defaultVoice) out.defaultVoice = String(m.defaultVoice).trim();
  if (Number.isFinite(Number(m.rank)) && m.rank !== undefined && m.rank !== null && m.rank !== '') out.rank = Number(m.rank);
  if (m.pace === 'atempo') out.pace = m.pace;
  if (m.lexicon) out.lexicon = path.basename(String(m.lexicon));
  for (const field of ['env', 'options']) {
    if (m[field] === undefined) continue;
    if (!isRecord(m[field])) fail(`"${field}" must be a JSON object.`);
    if (Object.keys(m[field]).length) out[field] = m[field];
  }
  if (m.cards !== undefined && m.cards !== '') {
    if (m.cards !== 'all' && !isStrings(m.cards)) fail('"cards" must be "all" or a list of graphics cards.');
    if (m.cards.length) out.cards = m.cards;
  }
  if (m.memoryMiB !== undefined && m.memoryMiB !== '') {
    if (!(Number(m.memoryMiB) > 0)) fail('"memoryMiB" must be a number of MiB.');
    out.memoryMiB = Number(m.memoryMiB);
  }
  if (m.parallel !== undefined && m.parallel !== '') {
    if (!(Number.isInteger(Number(m.parallel)) && Number(m.parallel) >= 1)) fail('"parallel" must be a whole number of sentences.');
    out.parallel = Number(m.parallel);
  }
  if (out.env && !Object.values(out.env).every((v) => typeof v === 'string')) fail('Every value in "env" must be text.');
  for (const field of ['requires', 'check']) {
    if (m[field] === undefined) continue;
    if (!isStrings(m[field])) fail(`"${field}" must be a list of text.`);
    if (m[field].length) out[field] = m[field];
  }
  return out;
}

/** A folder name made from an engine's name, not yet used by any engine. */
function freshId(name) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'engine';
  const taken = new Set(listEngines().map((e) => e.id));
  let id = slug;
  for (let n = 2; taken.has(id); n++) id = `${slug}-${n}`;
  return id;
}

/**
 * Saves an engine in the user's folder. Without an id a new folder is made, named after the
 * engine; with one, that engine's `engine.json` is replaced. Engines that come with Rhapsode
 * are never written to: `copyEngine` first makes the user's copy.
 * @param {string | null} id
 * @param {unknown} manifest
 * @returns {Engine}
 */
export function saveEngine(id, manifest) {
  const clean = checkManifest(manifest);
  if (id) {
    const engine = getEngine(id);
    if (!isOwn(engine)) throw new Error(`${engine.name} comes with Rhapsode. Make your own copy of it first.`);
  }
  const folder = id ?? freshId(clean.name);
  writeFileSync(path.join(ensureDir(path.join(OWN_ENGINES, folder)), 'engine.json'), JSON.stringify(clean, null, 2) + '\n');
  checks.delete(folder);
  return getEngine(folder);
}

/**
 * Copies an engine that comes with Rhapsode into the user's folder, where it takes the built-in
 * one's place and can be changed.
 * @returns {Engine}
 */
export function copyEngine(id) {
  const engine = getEngine(id);
  if (isOwn(engine)) return engine;
  cpSync(engine.dir, path.join(ensureDir(OWN_ENGINES), id), { recursive: true, errorOnExist: true, force: false });
  checks.delete(id);
  return getEngine(id);
}

/**
 * Takes one of the user's engines away by moving its folder to the desktop's wastebasket, from
 * which it can be put back.
 */
export function binEngine(id) {
  const engine = getEngine(id);
  if (!isOwn(engine)) throw new Error(`${engine.name} comes with Rhapsode and stays.`);
  const run = spawnSync('gio', ['trash', engine.dir], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`The folder could not be moved to the wastebasket: ${(run.stderr || run.error?.message || '').trim()}`);
  checks.delete(id);
}

/** @type {{ at: number, value: { cards: { index: number, uuid: string, name: string, memoryMiB: number, usedMiB: number, busy: number }[], error?: string } } | null} */
let cardsSeen = null;

/**
 * The graphics cards the driver reports, for pinning an engine to one of them. A card is named
 * to an engine by its UUID, because the order of cards can differ between programs.
 */
export function graphicsCards(maxAge = 15_000) {
  if (cardsSeen && Date.now() - cardsSeen.at < maxAge) return cardsSeen.value;
  const run = spawnSync('nvidia-smi', ['--query-gpu=index,uuid,name,memory.total,memory.used,utilization.gpu', '--format=csv,noheader,nounits'], { encoding: 'utf8', timeout: 8000, env: { ...process.env, ...cardEnv().env } });
  const value =
    run.status === 0
      ? {
          cards: run.stdout.trim().split('\n').filter(Boolean).map((line) => {
            const [index, uuid, name, memory, used, busy] = line.split(',').map((s) => s.trim());
            return { index: Number(index), uuid, name, memoryMiB: Number(memory), usedMiB: Number(used) || 0, busy: Number(busy) || 0 };
          }),
        }
      : { cards: [], error: (run.stdout || run.stderr || run.error?.message || 'nvidia-smi did not run').trim().split('\n')[0] };
  cardsSeen = { at: Date.now(), value };
  return value;
}

function onPath(program) {
  const names = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'].map((end) => program + end) : [program];
  return (process.env.PATH ?? '').split(path.delimiter).some((dir) => names.some((name) => existsSync(path.join(dir, name))));
}

/** Replaces {placeholders} in one argument. Unknown names are left as written. */
function fill(arg, /** @type {Record<string, unknown>} */ values) {
  return expand(arg).replace(/\{([A-Za-z0-9_.]+)\}/g, (whole, name) => {
    const value = name.split('.').reduce((v, key) => (v == null ? v : v[key]), /** @type {any} */ (values));
    return value == null ? whole : String(value);
  });
}

/**
 * @param {string[]} argv
 * @param {{ cwd?: string, env: NodeJS.ProcessEnv, stdin?: string, onLine?: (line: string) => void, signal?: AbortSignal }} opts
 */
function run(argv, { cwd, env, stdin, onLine, signal }) {
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0], argv.slice(1), { cwd, env: { ...process.env, ...env }, signal, stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    let buffered = '';
    child.stdout.on('data', (chunk) => {
      if (!onLine) return;
      buffered += chunk;
      let nl;
      while ((nl = buffered.indexOf('\n')) !== -1) {
        onLine(buffered.slice(0, nl));
        buffered = buffered.slice(nl + 1);
      }
    });
    child.stderr.on('data', (chunk) => (stderr = (stderr + chunk).slice(-4000)));
    child.on('error', (err) => reject(new Error(`Could not start ${argv[0]}: ${err.message}`)));
    child.on('close', (code) => (code === 0 ? resolve(undefined) : reject(new Error(`${argv[0]} exited with ${code}: ${stderr.trim()}`))));
    child.stdin.on('error', () => {});
    child.stdin.end(stdin ?? '');
  });
}

/** Does `each` for every item, `atOnce` of them at a time. */
async function inTurns(items, atOnce, each) {
  let next = 0;
  const worker = async () => {
    try {
      while (next < items.length) await each(items[next++]);
    } catch (err) {
      next = items.length;
      throw err;
    }
  };
  const results = await Promise.allSettled(Array.from({ length: Math.min(atOnce, items.length) }, worker));
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
}

/**
 * Synthesises every item of a job with the given engine.
 * @param {Engine} engine
 * @param {SynthJob} job
 * @param {{ onProgress?: Progress, signal?: AbortSignal }} [opts]
 */
export async function synthesize(engine, job, opts = {}) {
  const total = job.items.length;
  if (!total) return;
  let done = 0;
  const tick = () => opts.onProgress?.(++done, total);
  const base = {
    engineDir: engine.dir,
    voice: job.voice,
    speed: job.speed,
    inverseSpeed: +(1 / job.speed).toFixed(3),
    options: engine.options ?? {},
  };
  const cwd = engine.cwd ? fill(engine.cwd, base) : undefined;
  const own = Object.fromEntries(Object.entries(engine.env ?? {}).map(([name, value]) => [name, fill(value, base)]));

  if (engine.kind === 'command') {
    // One process per utterance, a few at a time.
    await inTurns(job.items, engine.parallel ?? 3, async (item) => {
      const part = item.out + '.' + randomUUID() + '.part.wav';
      const values = { ...base, text: item.text, out: part };
      const argv = (engine.command ?? []).map((a) => fill(a, values));
      await run(argv, { cwd, env: { ...cardEnv().env, ...own }, stdin: engine.input === 'arg' ? '' : item.text, signal: opts.signal });
      await rename(part, item.out);
      tick();
    });
    return;
  }

  if (engine.kind === 'batch') {
    // One process for the whole job. It reads a job file and prints {"done": key} per item. Two
    // cards mean two processes, one working from the front and one from the back; a worker leaves
    // an item whose file is already there, so they stop where they meet.
    let cards = engine.cards === 'all' ? graphicsCards().cards.map((c) => c.uuid) : engine.cards ?? [];
    if (engine.memoryMiB) {
      const required = engine.memoryMiB;
      cards = selectedCards(engine).filter((c) => c.memoryMiB >= required).map((c) => c.uuid);
      if (!cards.length) throw new Error(`${engine.name} needs a selected card with ${required} MiB of memory.`);
    }
    // A model spreads work only when the user selected several cards.
    const workers = engine.cards ? Math.min(total, 2) : 1;
    const teams = cards.length ? cards.slice(0, workers) : [''];
    const keys = new Set();
    const started = randomUUID();
    const results = await Promise.allSettled(
      teams.map(async (card, n) => {
        const jobFile = path.join(path.dirname(job.items[0].out), `job-${started}-${n}.json`);
        const items = n === 0 ? job.items : [...job.items].reverse();
        await writeFile(jobFile, JSON.stringify({ voice: job.voice, speed: job.speed, options: engine.options ?? {}, items }, null, 1));
        try {
          await run((engine.command ?? []).map((a) => fill(a, { ...base, job: jobFile })), {
            cwd,
            env: { ...cardEnv().env, ...own, ...(card ? { CUDA_VISIBLE_DEVICES: card } : {}) },
            signal: opts.signal,
            onLine: (line) => {
              if (!line.startsWith('{') || !line.includes('"done"')) return;
              let key = line;
              try {
                key = String(JSON.parse(line).done);
              } catch {
                // Counted by its line, then.
              }
              if (!keys.has(key)) {
                keys.add(key);
                tick();
              }
            },
          });
        } finally {
          await rm(jobFile, { force: true });
        }
      }),
    );
    const missing = job.items.filter((i) => !existsSync(i.out));
    // One card failing does not matter when the other did the whole job.
    const failed = results.find((r) => r.status === 'rejected');
    if (failed && (missing.length || opts.signal?.aborted)) throw /** @type {PromiseRejectedResult} */ (failed).reason;
    if (missing.length) throw new Error(`${engine.name} finished without writing ${missing.length} of ${total} files.`);
    return;
  }

  if (engine.kind === 'http-openai') {
    const url = (engine.baseUrl ?? '').replace(/\/$/, '') + '/v1/audio/speech';
    await inTurns(job.items, engine.parallel ?? 1, async (item) => {
      const res = await fetch(url, {
        method: 'POST',
        signal: opts.signal,
        headers: { 'content-type': 'application/json', ...(engine.headers ?? {}) },
        body: JSON.stringify({ model: engine.model, input: item.text, ...(job.voice.id && { voice: job.voice.id }), response_format: 'wav', speed: job.speed, ...(engine.options ?? {}) }),
      }).catch((err) => {
        throw new Error(`${engine.name} is not answering at ${url}: ${err.message}`);
      });
      if (!res.ok) throw new Error(`${engine.name} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const part = item.out + '.' + randomUUID() + '.part.wav';
      await writeFile(part, Buffer.from(await res.arrayBuffer()));
      await rename(part, item.out);
      tick();
    });
    return;
  }

  throw new Error(`Engine "${engine.id}" has unknown kind "${engine.kind}".`);
}

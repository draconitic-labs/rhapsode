#!/usr/bin/env node
// @ts-check
/**
 * rhapsode: a Markdown file in, a narrated video out, with nothing leaving this machine.
 *
 *   rhapsode <file.md>          narrate and render the file
 *   rhapsode app [file.md]      open the studio window
 *   rhapsode serve              run the studio's server without a window
 *   rhapsode script <file.md>   print what would be said, line by line
 *   rhapsode engines            list voice engines and whether each can run
 *   rhapsode doctor             check the programs Rhapsode depends on
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { CACHE_DIR, CONFIG_DIR, ensureDir, findBrowser, loadConfig } from '../src/config.js';

const HELP = `rhapsode: turn a Markdown file into a narrated video on this machine

  rhapsode <file.md> [options]   narrate and render the file
      --engine <id>              voice engine (default: the studio's choice, else the best that can run)
      --voice <id>               voice of that engine
      --speed <n>                speaking rate, 1 is normal
      --page                     the film as one web page, and no video
      --audio                    the narration as a sound file, and no video
      --silent                   no narration: estimated timing, video only
      --theme <id>               the theme to draw this video in (default: the studio's choice)
      --out <dir>                folder for the finished files (default ~/Videos/Rhapsode)
  rhapsode app [file.md]         open the studio window, on a file if one is given
  rhapsode serve [--port <n>]    run the studio's server and print its address
  rhapsode script <file.md>      print what would be said, line by line
  rhapsode engines               list voice engines and whether each can run
  rhapsode doctor                check the programs Rhapsode depends on
`;

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    engine: { type: 'string' },
    voice: { type: 'string' },
    speed: { type: 'string' },
    page: { type: 'boolean' },
    audio: { type: 'boolean' },
    silent: { type: 'boolean' },
    theme: { type: 'string' },
    out: { type: 'string' },
    port: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});

const [command, ...rest] = positionals;

/** One progress line, rewritten in place when the output is a terminal. */
function progressLine() {
  const label = { voice: 'Narrating', loudness: 'Levelling audio', frames: 'Drawing frames', encode: 'Encoding' };
  let last = '';
  return (stage, done, total) => {
    // In a terminal the line is rewritten at each percent; in a log file there is a line every ten.
    const step = process.stderr.isTTY ? 1 : 10;
    const text = `${label[stage] ?? stage}${total ? ` ${Math.floor((100 * done) / total / step) * step}%` : ''}`;
    if (text === last) return;
    last = text;
    process.stderr.write(process.stderr.isTTY ? `\r\x1b[K${text}` : text + '\n');
  };
}

function clock(seconds) {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

async function make(file) {
  const pipeline = await import('../src/pipeline.js');
  const { render, renderAudio, renderPage } = await import('../src/render/render.js');
  const { startServer } = await import('../src/server/server.js');
  const { toCheck, wordCount } = await import('../src/speech/script.js');

  if ([flags.silent, flags.audio, flags.page].filter(Boolean).length > 1) throw new Error('Choose one of --silent, --audio and --page.');
  const speed = flags.speed === undefined ? undefined : Number(flags.speed);
  if (speed !== undefined && !(Number.isFinite(speed) && speed > 0)) throw new Error('--speed must be a positive number.');
  if (flags.theme !== undefined) {
    const { listThemes } = await import('../src/direct/themes.js');
    const ids = listThemes().themes.map((t) => t.id);
    if (!ids.includes(flags.theme)) throw new Error(`There is no theme named "${flags.theme}". The themes are: ${ids.join(', ')}.`);
  }
  const opened = await pipeline.open(file, { reuseNarration: !flags.silent, look: flags.theme ? { theme: flags.theme } : undefined });
  console.error(`${opened.doc.source.title}: ${wordCount(opened.script)} words, about ${clock(opened.timeline.duration)}`);
  for (const w of opened.doc.warnings) console.error(`  note: ${w}`);
  // A figure that was not found is already among the notes above.
  for (const c of toCheck(opened.doc, opened.script)) if (c.kind !== 'figure') console.error(`  note: ${c.note}`);

  const progress = progressLine();
  if (!flags.silent) {
    await pipeline.voice(opened, { engine: flags.engine, voice: flags.voice, speed, onProgress: progress });
    if (process.stderr.isTTY) process.stderr.write('\r\x1b[K');
    const { chooseEngine, passedOver } = await import('../src/voice/engines.js');
    const spoke = chooseEngine(opened.timeline.engine?.id);
    console.error(`Narrated by ${spoke.name}, ${opened.timeline.engine?.voice}`);
    if ((flags.engine || loadConfig().engine) === 'auto') for (const e of passedOver(spoke)) console.error(`  ${e.name} could not run: ${e.reason}`);
  }
  const outputDir = flags.out ? path.resolve(flags.out) : undefined;
  if (flags.audio) {
    const result = await renderAudio(opened, { outputDir, onProgress: progress });
    if (process.stderr.isTTY) process.stderr.write('\r\x1b[K');
    console.error(`${clock(result.duration)} of audio`);
    console.log(result.audio);
    return;
  }
  const server = await startServer();
  server.adopt(opened);
  try {
    if (flags.page) {
      const result = await renderPage(opened, { baseUrl: server.url, outputDir });
      console.error(`${clock(result.duration)} of film in one page`);
      console.log(result.page);
      return;
    }
    const result = await render(opened, { baseUrl: server.url, outputDir, onProgress: progress });
    if (process.stderr.isTTY) process.stderr.write('\r\x1b[K');
    console.error(`${clock(result.duration)} of video from ${result.pictures} pictures in ${result.totalSec} s`);
    console.log(result.video);
  } finally {
    await server.close();
  }
}

async function script(file) {
  const pipeline = await import('../src/pipeline.js');
  const opened = await pipeline.open(file);
  for (const u of opened.script.utterances) {
    console.log(u.kind === 'speech' ? u.spoken : `[${u.holdSec?.toFixed(1)} s: ${u.display || 'pause'}]`);
  }
}

async function engines() {
  const { engineStatus, listEngines, listVoices } = await import('../src/voice/engines.js');
  for (const engine of listEngines()) {
    const status = engineStatus(engine);
    const voices = listVoices(engine).map((v) => v.id);
    console.log(`${engine.id.padEnd(20)} ${status.ok ? 'ready' : `not ready (${status.reason})`}`);
    console.log(`  ${engine.name}${engine.description ? `: ${engine.description}` : ''}`);
    if (voices.length) console.log(`  voices: ${voices.join(', ')}`);
  }
}

async function doctor() {
  const { engineStatus, listEngines } = await import('../src/voice/engines.js');
  let bad = 0;
  const line = (ok, what, detail) => {
    if (!ok) bad++;
    console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}${detail ? `: ${detail}` : ''}`);
  };
  const version = (program, args = ['-version']) => {
    const r = spawnSync(program, args, { encoding: 'utf8' });
    return r.status === 0 ? (r.stdout || r.stderr).split('\n')[0] : null;
  };
  line(Number(process.versions.node.split('.')[0]) >= 22, 'Node', process.versions.node);
  for (const program of ['ffmpeg', 'ffprobe']) {
    const v = version(program);
    line(Boolean(v), program, v ?? 'not found on PATH');
  }
  try {
    const browser = findBrowser();
    line(true, 'Browser for drawing frames', version(browser, ['--version']) ?? browser);
  } catch (err) {
    line(false, 'Browser for drawing frames', /** @type {Error} */ (err).message);
  }
  for (const engine of listEngines()) {
    const status = engineStatus(engine);
    console.log(`${status.ok ? 'ok  ' : 'note'}  Voice engine ${engine.id}${status.ok ? '' : `: ${status.reason}`}`);
  }
  if (!listEngines().some((e) => engineStatus(e).ok)) line(false, 'Voice engines', 'none can run; videos can still be made with --silent');
  const { cardEnv } = await import('../src/gpu.js');
  const gpu = spawnSync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader'], { encoding: 'utf8', env: { ...process.env, ...cardEnv().env } });
  if (cardEnv().note) console.log(`note  ${cardEnv().note}`);
  console.log(gpu.status === 0 ? `ok    Graphics: ${gpu.stdout.trim().split('\n').join('; ')}` : `note  Graphics: nvidia-smi failed (${(gpu.stderr || gpu.stdout || 'not found').trim().split('\n')[0]}). Voice engines that need CUDA will not run until it works.`);
  console.log(`\nSettings ${path.join(CONFIG_DIR, 'config.json')}\nCache    ${CACHE_DIR}\nVideos   ${loadConfig().outputDir}`);
  process.exitCode = bad ? 1 : 0;
}

/** The address of a studio that is already running, if there is one. */
async function running(lock) {
  if (!existsSync(lock)) return null;
  try {
    const { url } = JSON.parse(readFileSync(lock, 'utf8'));
    const res = await fetch(`${url}/api/settings`, { signal: AbortSignal.timeout(1500) });
    return res.ok ? url : null;
  } catch {
    return null;
  }
}

/**
 * Opens the studio window, on a file when one is given.
 * On Wayland Chrome names an --app window after its address and profile, here
 * "chrome-127.0.0.1__ui_-Default", and that is the StartupWMClass in the desktop entry.
 * --class only takes effect on X11.
 */
function openWindow(url, file) {
  const args = [
    `--app=${url}/ui/${file ? `#${encodeURIComponent(path.resolve(file))}` : ''}`,
    `--user-data-dir=${ensureDir(path.join(CONFIG_DIR, 'window'))}`,
    '--class=rhapsode',
    '--window-size=1560,980',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate',
    '--autoplay-policy=no-user-gesture-required',
  ];
  return spawn(findBrowser(), args, { stdio: 'ignore' });
}

async function app(file) {
  const lock = path.join(ensureDir(CACHE_DIR), 'studio.json');
  const existing = await running(lock);
  if (existing) {
    // The window's own program hands the new window to the one already open and exits.
    openWindow(existing, file);
    return;
  }
  const { startServer } = await import('../src/server/server.js');
  const server = await startServer();
  writeFileSync(lock, JSON.stringify({ url: server.url, pid: process.pid }));
  const stop = async () => {
    if (existsSync(lock)) unlinkSync(lock);
    await server.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  openWindow(server.url, file).on('exit', stop);
}

async function serve() {
  const { startServer } = await import('../src/server/server.js');
  const server = await startServer({ port: flags.port ? Number(flags.port) : undefined });
  console.log(`${server.url}/ui/`);
}

try {
  if (flags.help || !command) console.log(HELP);
  else if (command === 'app') await app(rest[0]);
  else if (command === 'serve') await serve();
  else if (command === 'engines') await engines();
  else if (command === 'doctor') await doctor();
  else if (command === 'script') await script(rest[0] ?? '');
  else if (/\.(md|markdown)$/i.test(command)) await make(command);
  else {
    console.error(`Unknown command "${command}".\n\n${HELP}`);
    process.exitCode = 2;
  }
} catch (err) {
  if (process.stderr.isTTY) process.stderr.write('\r\x1b[K');
  console.error(/** @type {Error} */ (err).message);
  process.exitCode = 1;
}

// @ts-check
/**
 * Stage 5, render: the plan becomes files.
 *
 *   <Title>.mp4           the video, with narration, chapters and captions inside
 *   <Title>.html          the film as one web page that plays anywhere
 *   <Title>.m4a           the narration alone, with chapters, for listening
 *   <Title>.srt           captions
 *   <Title>-chapters.txt  "0:00 Title" lines for a video description
 *   <Title>.txt           the narration as text
 *
 * The user's `output` settings decide the picture size, the encoder and which of the smaller
 * files are written. `renderAudio` writes the narration and the text files without a video, and
 * `renderPage` the web page alone.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { ROOT, ensureDir, isForbidden, loadConfig } from '../config.js';
import { ffmpeg, probe } from '../ffmpeg.js';
import { captureFrames, packFilm } from './capture.js';
import { chapterList, ffmetadata, srt, transcript } from './captions.js';
import { ENCODERS, pickEncoder } from './encoders.js';
import { filmPage } from './page.js';

/** @typedef {import('../pipeline.js').Opened} Opened */
/** @typedef {{ baseUrl: string, outputDir?: string, silent?: boolean, onProgress?: (stage: string, done: number, total: number) => void, signal?: AbortSignal }} RenderOptions */

/** A file-system-safe name that still reads like the title. */
function fileName(title) {
  const clean = title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).replace(/^\.+$/, '') || 'Untitled';
  // Reserve room for a disambiguating suffix and the longest companion-file extension.
  let name = '';
  for (const ch of clean) {
    if (Buffer.byteLength(name + ch) > 210) break;
    name += ch;
  }
  return name;
}

/**
 * The ffconcat list: each picture with how long it is held. Durations are written so their
 * running total lands exactly on frame boundaries, to the microsecond ffmpeg counts in.
 */
export function concatList(shots, fps) {
  const micro = (frames) => Math.round((frames * 1_000_000) / fps);
  const lines = ['ffconcat version 1.0'];
  // The image demuxer defaults to a 25 Hz clock. Durations alone then silently drop
  // and repeat frames before the fps filter ever sees them, especially at 60 fps.
  const image = (shot) => lines.push(`file '${shot.file.replace(/'/g, "'\\''")}'`, `option framerate ${fps}`);
  for (const shot of shots) {
    const duration = (micro(shot.frame + shot.count) - micro(shot.frame)) / 1_000_000;
    image(shot);
    lines.push(`duration ${duration.toFixed(6)}`);
  }
  // The demuxer applies a duration only when another entry follows.
  image(shots[shots.length - 1]);
  return lines.join('\n') + '\n';
}

/** Publish a media file only after ffmpeg finishes, preserving the previous copy on errors. */
async function encodeFile(args, opts) {
  const target = args.at(-1);
  const part = path.join(path.dirname(target), `.${randomUUID()}${path.extname(target)}`);
  try {
    await ffmpeg([...args.slice(0, -1), part], opts);
    await rename(part, target);
  } finally {
    await rm(part, { force: true });
  }
}

/** Where a document's finished files go, and how they are named. */
function target(opened, outputDir, silent = false) {
  const base = fileName(opened.plan.title) + (silent ? ' — Silent draft' : '');
  const key = opened.key + (silent ? '-draft' : '');
  const root = outputDir ?? loadConfig().outputDir;
  // Older exports have no marker. Their render records can still identify the source.
  const legacy = (silent ? ['render-draft.json'] : ['render.json', 'render-audio.json']).flatMap((record) => {
    try {
      return [JSON.parse(readFileSync(path.join(opened.workDir, record), 'utf8')).folder];
    } catch {
      return [];
    }
  });
  for (let n = 0; ; n++) {
    const suffix = n > 0 ? ` (${opened.key.slice(-10)}${n > 1 ? '-' + n : ''})` : '';
    const name = base + suffix;
    const outDir = path.join(root, name);
    if (isForbidden(outDir)) throw new Error('The output folder is one Rhapsode has been told to leave alone.');
    ensureDir(outDir);
    const out = (ext) => path.join(outDir, name + ext);
    const marker = path.join(outDir, '.rhapsode-source');
    if (!existsSync(marker) && !legacy.includes(outDir) && ['.mp4', '.html', '.m4a', '.txt', '.srt', '-chapters.txt'].some((ext) => existsSync(out(ext)))) continue;
    try {
      writeFileSync(marker, key, { flag: 'wx' });
    } catch (err) {
      if (/** @type {NodeJS.ErrnoException} */ (err).code !== 'EEXIST') throw err;
      if (readFileSync(marker, 'utf8') !== key) continue;
    }
    return { outDir, out };
  }
}

/**
 * The text files that go beside a video or a narration: captions, a chapter list, a transcript.
 * Each is written only when the user's settings ask for it.
 */
async function writeBeside(opened, out, want) {
  const { plan, script, timeline } = opened;
  const captions = want.captions && timeline.mode === 'voiced' ? out('.srt') : null;
  const chapters = want.chapters ? out('-chapters.txt') : null;
  const text = want.transcript ? out('.txt') : null;
  await Promise.all([
    captions && writeFile(captions, srt(script, timeline)),
    chapters && writeFile(chapters, chapterList(plan)),
    text && writeFile(text, transcript(script)),
  ]);
  return { captions, chapters, transcript: text };
}

const playerUrl = (/** @type {Opened} */ opened, /** @type {string} */ baseUrl) => `${baseUrl}/player/?plan=${encodeURIComponent(`/api/doc/${opened.key}/plan`)}`;

/** The film as one web page: its plan, fonts, pictures and voice, and the player that draws it. */
async function writePage(/** @type {Opened} */ opened, /** @type {string} */ baseUrl, /** @type {string} */ file, /** @type {AbortSignal | undefined} */ signal) {
  const { plan, script, timeline, workDir } = opened;
  const voice = path.join(workDir, `page-${randomUUID()}.m4a`);
  try {
    const { build } = await import('esbuild');
    const [pack, player, look] = await Promise.all([
      packFilm(playerUrl(opened, baseUrl), plan.stage),
      build({ entryPoints: [path.join(ROOT, 'player', 'page.js')], bundle: true, minify: true, format: 'iife', target: ['chrome111', 'firefox113', 'safari16.4'], write: false, legalComments: 'none' }),
      readFile(path.join(ROOT, 'player', 'page.css'), 'utf8'),
      ffmpeg(['-i', /** @type {string} */ (timeline.audio), '-ac', '1', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', voice], { signal }),
    ]);
    const sound = `data:audio/mp4;base64,${await readFile(voice, 'base64')}`;
    await writeFile(file, filmPage({ pack, script, timeline, sound, player: player.outputFiles[0].text, look }));
  } finally {
    await rm(voice, { force: true });
  }
}

/**
 * The web page alone, in seconds once the document is narrated.
 * @param {Opened} opened
 * @param {{ baseUrl: string, outputDir?: string, signal?: AbortSignal }} opts
 */
export async function renderPage(opened, opts) {
  if (opened.timeline.mode !== 'voiced' || !opened.timeline.audio) throw new Error('This document has no narration yet, so there is no film to put in a page.');
  const { out } = target(opened, opts.outputDir);
  await writePage(opened, opts.baseUrl, out('.html'), opts.signal);
  return { page: out('.html'), duration: opened.plan.duration };
}

/**
 * @param {Opened} opened
 * @param {RenderOptions} opts
 */
export async function render(opened, opts) {
  const framesDir = await mkdtemp(path.join(opened.workDir, 'frames-'));
  try {
    return await renderVideo(opened, opts, framesDir);
  } finally {
    await rm(framesDir, { recursive: true, force: true });
  }
}

/** @param {Opened} opened @param {RenderOptions} opts @param {string} framesDir */
async function renderVideo(opened, opts, framesDir) {
  const { output } = loadConfig();
  const { plan, timeline, script, workDir } = opened;
  const { stage } = plan;
  const { outDir, out } = target(opened, opts.outputDir, opts.silent);
  const encoderId = await pickEncoder(output.encoder);
  const encoder = ENCODERS[encoderId];

  // Fine renders type and vectors above the delivery resolution, capped at native UHD.
  const captureHeight = output.quality === 'fine' ? Math.min(2160, output.height * 1.5) : output.height;
  const started = Date.now();
  const { shots, total } = await captureFrames({
    playerUrl: playerUrl(opened, opts.baseUrl),
    framesDir,
    stage,
    scale: captureHeight / stage.height,
    duration: plan.duration,
    signal: opts.signal,
    onProgress: (done, all) => opts.onProgress?.('frames', done, all),
  });
  const captureSec = (Date.now() - started) / 1000;

  const list = path.join(framesDir, 'frames.ffconcat');
  const meta = path.join(framesDir, 'chapters.ffmetadata');
  const voiced = !opts.silent && timeline.mode === 'voiced' && timeline.audio;
  const track = voiced && output.captionTrack ? path.join(framesDir, 'captions.srt') : null;
  await Promise.all([
    writeFile(list, concatList(shots, stage.fps)),
    writeFile(meta, ffmetadata(plan)),
    track && writeFile(track, srt(script, timeline)),
  ]);

  const inputs = ['-f', 'concat', '-safe', '0', '-i', list];
  const maps = ['-map', '0:v:0'];
  let index = 1;
  if (voiced) {
    inputs.push('-i', /** @type {string} */ (timeline.audio));
    maps.push('-map', `${index++}:a:0`);
  }
  if (track) {
    inputs.push('-i', track);
    maps.push('-map', `${index++}:s:0`);
  }
  inputs.push('-f', 'ffmetadata', '-i', meta);
  maps.push('-map_metadata', String(index), '-map_chapters', String(index));

  opts.onProgress?.('encode', 0, total);
  const mp4 = out('.mp4');
  await encodeFile(
    [
      ...inputs,
      ...maps,
      // Convert with the HD matrix and video range, so black is stored as exactly black. Each picture
      // is converted once, and only then repeated for as many frames as it is held.
      '-vf', `scale=-2:${output.height}:flags=lanczos+accurate_rnd:out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv,fps=${stage.fps}`,
      ...encoder.args(output.quality),
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
      ...(voiced ? ['-c:a', 'aac', '-b:a', '192k'] : []),
      ...(track ? ['-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng'] : []),
      '-t', (total / stage.fps).toFixed(6),
      '-movflags', '+faststart',
      '-progress', 'pipe:2',
      mp4,
    ],
    {
      signal: opts.signal,
      onStderr: (text) => {
        const m = /frame=\s*(\d+)/.exec(text);
        if (m) opts.onProgress?.('encode', Math.min(Number(m[1]), total), total);
      },
    },
  );

  /** @type {string | null} */
  let m4a = null;
  if (voiced && output.audio) {
    m4a = out('.m4a');
    await encodeFile(['-i', mp4, '-map', '0:a:0', '-c:a', 'copy', '-map_metadata', '0', '-map_chapters', '0', '-movflags', '+faststart', m4a], { signal: opts.signal });
  }

  if (voiced && output.page) await writePage(opened, opts.baseUrl, out('.html'), opts.signal);
  const beside = await writeBeside(opened, out, opts.silent ? { ...output, captions: false } : output);
  const info = await probe(mp4);
  const video = info.streams.find((s) => s.codec_type === 'video');
  const result = {
    video: mp4,
    audio: m4a,
    captions: beside.captions,
    chapters: beside.chapters,
    folder: outDir,
    source: opened.file,
    title: plan.title + (opts.silent ? ' — Silent draft' : ''),
    duration: Number(info.format.duration),
    width: Number(video?.width ?? 0),
    height: Number(video?.height ?? 0),
    encoder: encoderId,
    frames: Number(video?.nb_frames ?? 0),
    expectedFrames: total,
    pictures: shots.length,
    captureSec: Math.round(captureSec),
    totalSec: Math.round((Date.now() - started) / 1000),
    bytes: Number(info.format.size),
    voiced: Boolean(voiced),
  };
  await writeFile(path.join(workDir, opts.silent ? 'render-draft.json' : 'render.json'), JSON.stringify(result, null, 1));
  return result;
}

/**
 * The narration alone, as a file to listen to: `<Title>.m4a` with chapters, and the same text
 * files a video gets. No frames are drawn, so it takes seconds once the document is narrated.
 * @param {Opened} opened
 * @param {{ outputDir?: string, onProgress?: (stage: string, done: number, total: number) => void, signal?: AbortSignal }} [opts]
 */
export async function renderAudio(opened, opts = {}) {
  const { output } = loadConfig();
  const { plan, timeline, workDir } = opened;
  if (timeline.mode !== 'voiced' || !timeline.audio) throw new Error('This document has no narration yet, so there is no audio to write.');
  const { outDir, out } = target(opened, opts.outputDir);
  const started = Date.now();
  const meta = path.join(workDir, `chapters-${Date.now()}.ffmetadata`);
  await writeFile(meta, ffmetadata(plan));
  opts.onProgress?.('encode', 0, 1);
  const m4a = out('.m4a');
  try {
    await encodeFile(
      ['-i', timeline.audio, '-f', 'ffmetadata', '-i', meta, '-map', '0:a:0', '-map_metadata', '1', '-map_chapters', '1', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', m4a],
      { signal: opts.signal },
    );
  } finally {
    await unlink(meta).catch(() => {});
  }
  opts.onProgress?.('encode', 1, 1);
  const beside = await writeBeside(opened, out, output);
  const info = await probe(m4a);
  const result = {
    video: null,
    audio: m4a,
    captions: beside.captions,
    chapters: beside.chapters,
    folder: outDir,
    source: opened.file,
    title: plan.title,
    duration: Number(info.format.duration),
    totalSec: Math.round((Date.now() - started) / 1000),
    bytes: Number(info.format.size),
    voiced: true,
  };
  await writeFile(path.join(workDir, 'render-audio.json'), JSON.stringify(result, null, 1));
  return result;
}

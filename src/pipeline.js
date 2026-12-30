// @ts-check
/**
 * The pipeline: the five stages run in order for one Markdown file, with their artifacts kept in
 * the document's work folder (`~/.cache/rhapsode/docs/<key>/`).
 *
 *   open(file)    ingest, speech, and a draft or previously voiced timeline: enough to preview
 *   voice(file)   synthesise the narration and measure the timeline
 *   render(file)  draw the frames and write the video (src/render/render.js)
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CACHE_DIR, ensureDir, isForbidden, loadConfig } from './config.js';
import { buildPlan } from './direct/plan.js';
import { themeOf } from './direct/themes.js';
import { leaveOut } from './ingest/leave-out.js';
import { ingest } from './ingest/markdown.js';
import { loadOwn } from './settings.js';
import { blockParts } from './speech/parts.js';
import { buildScript } from './speech/script.js';
import { chooseEngine } from './voice/engines.js';
import { draftTimeline, voiceTimeline } from './voice/timeline.js';

/** @typedef {import('./types').Doc} Doc */
/** @typedef {import('./types').Script} Script */
/** @typedef {import('./types').Timeline} Timeline */
/** @typedef {import('./types').Plan} Plan */
/**
 * @typedef {Object} Opened
 * @property {string} key
 * @property {string} file
 * @property {string} workDir
 * @property {Doc} doc
 * @property {number} chapterLevel  Source heading level before exclusions.
 * @property {Partial<import('./direct/look.js').LookSettings>} look  Look settings given for this run only, over the user's.
 * @property {Script} script
 * @property {Timeline} timeline
 * @property {Plan} plan
 * @property {{ title: string, omitted: false | 'here' | 'everywhere', chapter: number | null, opening?: boolean }[]} outline
 *   Every chapter of the file in order, with its index in `plan.chapters` unless it is left out.
 * @property {{ id: string, kind: string, after: string | null, text: string }[]} dropped
 *   Single blocks the user has left out, each with the id of the block it followed.
 * @property {number} reworded  How many sentences the user has given other words.
 * @property {number} rewordedUnused  How many such replacements are not in use, because the file changed under them.
 */

/** A short, readable, stable name for a file's work folder. */
export function docKey(file) {
  const slug = path.basename(file).replace(/\.(md|markdown)$/i, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40).toLowerCase();
  return `${slug || 'doc'}-${createHash('sha1').update(path.resolve(file)).digest('hex').slice(0, 10)}`;
}

function scriptHash(/** @type {Script} */ script) {
  return createHash('sha256').update(JSON.stringify(script.utterances)).digest('hex').slice(0, 16);
}

const save = (dir, name, data) => writeFile(path.join(dir, name), JSON.stringify(data, null, 1));

/**
 * @param {Opened} opened
 * @param {Timeline} timeline
 * @returns {Plan}
 */
function plan(opened, timeline) {
  const { key } = opened;
  const config = loadConfig();
  const look = { ...config.look, ...opened.look };
  return buildPlan(opened.doc, timeline, {
    stage: config.stage,
    chapterLevel: opened.chapterLevel,
    reading: config.reading,
    look,
    theme: themeOf(look.theme).theme,
    assetUrl: (file) => `/api/doc/${key}/asset?p=${encodeURIComponent(file)}`,
    audioUrl: `/api/doc/${key}/audio?v=${timeline.audioVersion ?? timeline.scriptHash ?? ''}-${timeline.engine ? `${timeline.engine.id}-${timeline.engine.voice}-${timeline.engine.speed}` : ''}`,
  });
}

/**
 * Reads a Markdown file and prepares it for preview.
 * @param {string} file
 * @param {{ reuseNarration?: boolean, look?: Partial<import('./direct/look.js').LookSettings> }} [opts]
 *   `look` is for this run only: the command line's `--theme`, a tool drawing every theme.
 * @returns {Promise<Opened>}
 */
export async function open(file, opts = {}) {
  file = path.resolve(file);
  if (!/\.(md|markdown)$/i.test(file)) throw new Error(`${path.basename(file)} is not a Markdown file.`);
  if (isForbidden(file)) throw new Error('That file is in a folder Rhapsode has been told not to read.');
  if (!existsSync(file)) throw new Error(`File not found: ${file}`);

  const key = docKey(file);
  const workDir = ensureDir(path.join(CACHE_DIR, 'docs', key));
  const config = loadConfig();
  const own = loadOwn(key);
  const doc = await ingest(file);
  const unread = themeOf(opts.look?.theme ?? config.look.theme).problem;
  if (unread) doc.warnings.push(unread);
  // What the user has chosen to leave out goes before anything is said or drawn.
  const { blocks, sections, dropped, chapterLevel } = leaveOut(doc.blocks, config.reading, own.omit, own.skip);
  doc.blocks = blocks;
  const script = await buildScript(doc, { reading: config.reading, says: own.says });
  const hash = scriptHash(script);

  // Reuse the narration made earlier, as long as the words have not changed since.
  /** @type {Timeline} */
  let timeline = { ...draftTimeline(script, config.speed), scriptHash: hash };
  const saved = path.join(workDir, 'timeline.json');
  if (opts.reuseNarration !== false && existsSync(saved)) {
    try {
      const prior = /** @type {Timeline} */ (JSON.parse(readFileSync(saved, 'utf8')));
      if (prior.mode === 'voiced' && prior.scriptHash === hash && prior.audio && existsSync(prior.audio)) timeline = prior;
    } catch {
      // An unreadable timeline is the same as none.
    }
  }

  /** @type {Opened} */
  const opened = { key, file, workDir, doc, script, chapterLevel, look: opts.look ?? {}, timeline, plan: /** @type {any} */ (null), outline: [], dropped: [], reworded: script.utterances.filter((u) => u.written !== undefined).length, rewordedUnused: 0 };
  opened.dropped = dropped.map(({ block, after }) => ({ id: block.id, kind: block.kind, after, text: blockParts(block, config.reading).map((p) => p.display).join(' ').slice(0, 240) }));
  opened.rewordedUnused = Object.keys(own.says).length - opened.reworded;
  opened.plan = plan(opened, timeline);
  // The chapters that remain are the plan's chapters in order, after a first one that stands
  // for whatever comes before the first chapter heading.
  const lead = opened.plan.chapters.length - sections.filter((s) => !s.omitted).length;
  let next = Math.max(0, lead);
  opened.outline = [
    ...(lead > 0 ? [{ title: opened.plan.chapters[0].title, omitted: /** @type {false} */ (false), chapter: 0, opening: true }] : []),
    ...sections.map((s) => ({ ...s, chapter: s.omitted ? null : next++ })),
  ];
  await Promise.all([save(workDir, 'doc.json', doc), save(workDir, 'script.json', script), save(workDir, 'plan.json', opened.plan)]);
  return opened;
}

/**
 * Narrates an opened document. Updates `opened` in place.
 * @param {Opened} opened
 * @param {{ engine?: string, voice?: string, speed?: number,
 *           onProgress?: (stage: string, done: number, total: number) => void, signal?: AbortSignal }} [opts]
 */
export async function voice(opened, opts = {}) {
  const config = loadConfig();
  // `auto` is settled here, so that the timeline says which engine really spoke. A voice chosen for
  // one engine means nothing to another, so it is used only when its engine is.
  const wanted = opts.engine || config.engine;
  const engine = chooseEngine(wanted);
  const voice = opts.voice || (engine.id === config.engine ? config.voice : '');
  const timeline = await voiceTimeline(opened.script, {
    engine: engine.id,
    voice,
    speed: opts.speed ?? config.speed,
    loudness: config.output.loudness,
    workDir: opened.workDir,
    onProgress: opts.onProgress,
    signal: opts.signal,
  });
  timeline.scriptHash = scriptHash(opened.script);
  opened.timeline = timeline;
  opened.plan = plan(opened, timeline);
  await Promise.all([save(opened.workDir, 'timeline.json', timeline), save(opened.workDir, 'plan.json', opened.plan)]);
  return opened;
}

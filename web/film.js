// @ts-check
/** A document as a film: its script, the plan its stage is drawn from, and its files. */
import { buildPlan } from '../src/direct/plan.js';
import { leaveOut } from '../src/ingest/leave-out.js';
import { ingestText } from '../src/ingest/markdown.js';
import { chapterList, srt, transcript } from '../src/render/captions.js';
import { buildScript, wordCount } from '../src/speech/script.js';
import { TAIL_SEC, draftTimeline, round } from '../src/voice/draft.js';
import { figuresFrom } from './files.js';

/** @typedef {import('../src/types').Timeline} Timeline */

export const STAGE = { width: 1920, height: 1080, fps: 30 };
const READING = { equations: 'read', tables: 'read', code: 'show', figures: 'show', quotes: 'read', references: 'card', pauses: 1, holds: 1, omitSections: [] };
/** Parts of a README that are for looking up, not for hearing. */
export const REFERENCE = ['table of contents', 'contents', 'toc', 'contributors', 'contributors ✨', 'sponsors', 'backers', 'star history', 'license', 'licence', 'licensing', 'acknowledgements', 'acknowledgments'];

/**
 * @param {import('./files.js').Source} source
 * @param {{ docPath?: string, reading?: Partial<typeof READING>, omit?: string[] }} [opts]
 */
export async function read(source, opts = {}) {
  const docPath = opts.docPath ?? source.name;
  const reading = { ...READING, ...opts.reading };
  const doc = await ingestText(source.text, '/' + docPath, figuresFrom(source, docPath));
  const { blocks, sections, chapterLevel } = leaveOut(doc.blocks, /** @type {any} */ (reading), opts.omit ?? []);
  doc.blocks = blocks;
  // Badges stand in lines of text and are nothing to hear about.
  doc.warnings = doc.warnings.filter((w) => !w.startsWith('Image inside a line of text'));
  const script = await buildScript(doc, { reading });
  if (!script.utterances.some((u) => u.kind === 'speech')) throw new Error('There are no words in that file to read.');
  const draft = draftTimeline(script);
  return {
    source,
    doc,
    script,
    sections,
    draft,
    words: wordCount(script),
    /** @param {Timeline} timeline @param {{ look?: any, theme: any }} dress */
    plan: (timeline, { look, theme }) => buildPlan(doc, timeline, { stage: STAGE, chapterLevel, reading, look, theme, assetUrl: (url) => url }),
  };
}

/** @typedef {Awaited<ReturnType<typeof read>>} Film */

/**
 * The timeline once every sentence has been spoken, from how long each took.
 * @param {Film['script']} script
 * @param {(id: string) => number} seconds
 * @returns {Timeline}
 */
export function spokenTimeline(script, seconds) {
  let t = 0;
  const cues = script.utterances.map((u) => {
    const length = u.kind === 'hold' ? (u.holdSec ?? 0) : seconds(u.id);
    const cue = { utteranceId: u.id, blockId: u.blockId, start: round(t), end: round(t + length) };
    t += length + u.pauseSec;
    return cue;
  });
  return { version: 1, mode: 'voiced', duration: round(t + TAIL_SEC), cues };
}

export { chapterList, srt, transcript };

// @ts-check
/**
 * Stage 2, speech: a `Doc` becomes a `Script`, the ordered list of things to say and silences to
 * hold. The script is the same whichever voice reads it; pronunciations are applied later, when
 * a voice is chosen.
 */
import { mathSpeechReady } from './math.js';
import { PAUSE, blockParts } from './parts.js';

/** @typedef {import('../types').Doc} Doc */
/** @typedef {import('../types').Script} Script */
/** @typedef {import('../types').Utterance} Utterance */

const round = (seconds) => Math.round(seconds * 1000) / 1000;

/**
 * @param {Doc} doc
 * @param {{ reading?: { equations?: string, tables?: string, pauses?: number, holds?: number },
 *           says?: Record<string, { was: string | null, say: string }> }} [opts]
 *   `reading` is the user's settings; `says` replaces what is spoken for single utterances, by id,
 *   and only while the file's wording there is still the one the replacement was written for.
 * @returns {Promise<Script>}
 */
export async function buildScript(doc, opts = {}) {
  await mathSpeechReady();
  const pauses = opts.reading?.pauses ?? 1;
  const holds = opts.reading?.holds ?? 1;
  const says = opts.says ?? {};
  /** @type {Utterance[]} */
  const utterances = [];
  for (const block of doc.blocks) {
    if (block.kind === 'heading' && block.level <= 2 && utterances.length) {
      const prev = utterances[utterances.length - 1];
      prev.pauseSec = Math.max(prev.pauseSec, round(PAUSE.beforeChapter * pauses));
    }
    for (const part of blockParts(block, opts.reading)) {
      const own = says[part.u];
      const reworded = part.kind === 'speech' && own?.say && (own.was === null || own.was === part.spoken) ? own.say : null;
      utterances.push({
        id: part.u,
        blockId: block.id,
        kind: part.kind,
        display: part.display,
        spoken: reworded ?? part.spoken,
        ...(reworded ? { written: part.spoken } : {}),
        pauseSec: round(part.pauseSec * pauses),
        ...(part.kind === 'hold' ? { holdSec: round((part.holdSec ?? 0) * holds) } : {}),
      });
    }
  }
  return { version: 1, docSha: doc.source.sha256, utterances };
}

/**
 * Places to look at before making a video: the file meant something to be read or shown here,
 * and it could not be. Worked out from the document and its script each time it is asked for;
 * nothing is stored, so a narration made earlier is still the current one.
 * @param {Doc} doc The document the script was built from.
 * @param {Script} script
 * @returns {{ id: string, kind: 'figure' | 'equation' | 'text', label: string, note: string }[]}
 *   By utterance, in reading order. `label` names the place in the script; `note` says what
 *   happens there and where it is in the file.
 */
export function toCheck(doc, script) {
  /** @type {Map<string, import('../types').Block>} */
  const blocks = new Map();
  const take = (/** @type {import('../types').Block[]} */ list) => {
    for (const b of list) {
      blocks.set(b.id, b);
      if (b.kind === 'quote') take(b.children);
    }
  };
  take(doc.blocks);
  /** @type {ReturnType<typeof toCheck>} */
  const out = [];
  for (const u of script.utterances) {
    if (u.kind !== 'hold') continue;
    const block = blocks.get(u.id.slice(0, u.id.lastIndexOf(':')));
    if (!block) continue;
    const where = block.lines ? ` Line ${block.lines[0] + 1} of the file.` : '';
    if (block.kind === 'figure') {
      if (!block.found) out.push({ id: u.id, kind: 'figure', label: 'Figure not found', note: `The file of this figure was not found, so its name is shown in its place: ${block.src}.${where}` });
    } else if (!u.display && block.kind === 'math') out.push({ id: u.id, kind: 'equation', label: 'Equation with no spoken reading', note: `No spoken reading could be made for this equation, so it is shown in silence.${where}` });
    // A rule and an empty row of a table have nothing to say and are meant to have nothing.
    else if (!u.display && block.kind !== 'rule' && block.kind !== 'table') out.push({ id: u.id, kind: 'text', label: 'Nothing to read aloud', note: `Nothing in this line can be read aloud, so it is shown in silence.${where}` });
  }
  return out;
}

/** Words in the script, for estimates. */
export function wordCount(/** @type {Script} */ script) {
  let n = 0;
  for (const u of script.utterances) if (u.kind === 'speech') n += u.spoken.split(/\s+/).length;
  return n;
}

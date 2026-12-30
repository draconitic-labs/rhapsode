// @ts-check
/** The timeline a document has before any voice has read it, estimated from its words. */

/** @typedef {import('../types').Script} Script */
/** @typedef {import('../types').Timeline} Timeline */
/** @typedef {import('../types').Cue} Cue */

/** Silence after the last word, so the video does not end on a cut. */
export const TAIL_SEC = 1.2;
/** Reading speed used for drafts, in characters a second. */
const DRAFT_CHARS_PER_SEC = 15.5;

/** Times are kept to the millisecond. */
export const round = (/** @type {number} */ t) => Math.round(t * 1000) / 1000;

/**
 * @param {Script} script
 * @param {number} [speed]
 * @returns {Timeline}
 */
export function draftTimeline(script, speed = 1) {
  /** @type {Cue[]} */
  const cues = [];
  let t = 0;
  for (const u of script.utterances) {
    const length = u.kind === 'hold' ? (u.holdSec ?? 0) : Math.max(0.5, u.spoken.length / DRAFT_CHARS_PER_SEC / speed);
    cues.push({ utteranceId: u.id, blockId: u.blockId, start: round(t), end: round(t + length) });
    t += length + u.pauseSec;
  }
  return { version: 1, mode: 'draft', duration: round(t + TAIL_SEC), cues };
}

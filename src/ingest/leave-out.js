// @ts-check
/**
 * Leaving things out. The user can drop whole sections by their heading, whole kinds of block
 * and single blocks, without touching the file, and a cross-reference under a chapter heading is
 * moved onto that heading. It is done here, on the `Doc`, before anything is said or drawn, so the
 * script and the stage are built from the same blocks.
 */
import { plain } from './markdown.js';

/** @typedef {import('../types').Block} Block */
/** @typedef {import('../config.js').Config['reading']} Reading */

const norm = (title) => String(title).trim().replace(/\s+/g, ' ').toLowerCase();

/** The heading level that starts a chapter: 2, or 1 in a file that uses several level-1 headings. */
export function chapterLevelOf(/** @type {Block[]} */ blocks) {
  return blocks.filter((b) => b.kind === 'heading' && b.level === 1).length > 1 ? 1 : 2;
}

/** Whether any of these inline nodes, or one inside them, links to another note or page. */
const links = (inlines) => inlines.some((n) => n.t === 'wikilink' || n.t === 'link' || (Array.isArray(n.c) && links(n.c)));

/**
 * A cross-reference: a paragraph wholly in italics that points to other notes, such as
 * "Deep dive: L01 to L04". Under a chapter heading it belongs to the chapter's card, not to the
 * narration.
 */
const isReference = (/** @type {Block} */ block) =>
  block.kind === 'paragraph' && block.inlines.some((n) => n.t === 'em') && block.inlines.every((n) => n.t === 'em' || n.t === 'break' || (n.t === 'text' && !n.v.trim())) && links(block.inlines);

/** @returns {Block | null} */
function kept(/** @type {Block} */ block, /** @type {Reading} */ reading) {
  if (block.kind === 'table' && reading.tables === 'omit') return null;
  if (block.kind === 'figure' && reading.figures === 'omit') return null;
  if (block.kind === 'code' && (block.lang === 'mermaid' ? reading.figures : reading.code) === 'omit') return null;
  if (block.kind === 'quote') {
    if (reading.quotes === 'omit') return null;
    const children = /** @type {Block[]} */ (block.children.map((child) => kept(child, reading)).filter(Boolean));
    if (!children.length && !block.title?.length) return null;
    return { ...block, children };
  }
  return block;
}

/**
 * @param {Block[]} blocks
 * @param {Reading} reading
 * @param {string[]} [chapters] Titles of chapters left out of this document only.
 * @param {string[]} [single] Ids of single blocks left out of this document only. A block's id comes
 *   from its words, so one that has been rewritten is read again.
 * @returns {{ blocks: Block[], chapterLevel: number, sections: { title: string, omitted: false | 'here' | 'everywhere' }[], dropped: { block: Block, after: string | null }[] }}
 *   The blocks that remain, every chapter of the file with whether it was left out, and the single
 *   blocks left out, each with the id of the block before it.
 */
export function leaveOut(blocks, reading, chapters = [], single = []) {
  const not = new Set(single);
  /** @type {{ block: Block, after: string | null }[]} */
  const dropped = [];
  const everywhere = new Set(reading.omitSections.map(norm));
  const here = new Set(chapters.map(norm));
  const level = chapterLevelOf(blocks);
  /** @type {Block[]} */
  const out = [];
  /** @type {{ title: string, omitted: false | 'here' | 'everywhere' }[]} */
  const sections = [];
  // While a section is being skipped, the level of the heading that opened it.
  let skipping = 0;
  for (const block of blocks) {
    if (block.kind === 'heading') {
      if (skipping && block.level <= skipping) skipping = 0;
      const title = plain(block.inlines).trim();
      const why = everywhere.has(norm(title)) ? 'everywhere' : block.level === level && here.has(norm(title)) ? 'here' : false;
      if (!skipping && why) skipping = block.level;
      if (block.level === level) sections.push({ title, omitted: skipping ? why || 'everywhere' : false });
    }
    if (skipping) continue;
    const block2 = kept(block, reading);
    if (!block2) continue;
    if (not.has(block.id)) dropped.push({ block: block2, after: out[out.length - 1]?.id ?? null });
    else out.push(block2);
  }
  // A cross-reference straight under a chapter heading goes onto the heading, to be shown on the
  // chapter's card. It is no longer a block, so it is not read.
  if (reading.references === 'card') {
    for (let i = 0; i + 1 < out.length; i++) {
      const head = out[i];
      if (head.kind !== 'heading' || head.level !== level || !isReference(out[i + 1])) continue;
      out[i] = { ...head, note: /** @type {any} */ (out[i + 1]).inlines };
      out.splice(i + 1, 1);
    }
  }
  return { blocks: out, chapterLevel: level, sections, dropped };
}

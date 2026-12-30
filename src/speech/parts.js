// @ts-check
/**
 * A block cut into parts: the pieces that are spoken one at a time and revealed one at a time.
 *
 * This is the single place that decides where a block divides and what each piece is called.
 * The speech stage turns parts into utterances; the stage renderer wraps the same parts in spans
 * carrying the same ids. Change the division here and both follow.
 */
import { flatten, sentences } from './runs.js';
import { displayOf, spokenMarker, spokenOf } from './spoken.js';
import { speakMath } from './math.js';

/** @typedef {import('../types').Block} Block */
/** @typedef {import('./runs.js').Run} Run */

/**
 * @typedef {Object} BlockPart
 * @property {string} u        Utterance id.
 * @property {'speech'|'hold'} kind
 * @property {string} display  Caption text.
 * @property {string} spoken   Text for the voice engine, before pronunciations.
 * @property {Run[]} [runs]    The runs this part shows, when it is inline text.
 * @property {number} [holdSec]
 * @property {number} pauseSec Silence after the part.
 * @property {number} [li]     Index of the list item this part belongs to.
 * @property {number} [row]    Index of the table row.
 * @property {string} [child]  Id of the block inside a quote that this part belongs to.
 * @property {boolean} [title] The part is a quote's title.
 */

/**
 * Seconds of silence after each kind of part. The sentence, paragraph and heading pauses follow the
 * owner's earlier narrations, where the voice paused about 0.38 s between sentences and 0.8 s between
 * paragraphs. Pauses half that long are what made this program's first narration sound hurried.
 */
export const PAUSE = {
  sentence: 0.32,
  paragraph: 0.75,
  documentTitle: 1.4,
  chapterHeading: 1.0,
  heading: 0.7,
  listItem: 0.4,
  list: 0.75,
  math: 0.65,
  tableRow: 0.35,
  /** Silence before a chapter heading, as a floor on whatever precedes it. */
  beforeChapter: 1.6,
};

/** Seconds a silent block stays on the stage. */
export const HOLD = {
  figure: 4,
  /** An equation or a table the user has chosen to show without reading it. */
  equation: (tex) => Math.min(9, 2.5 + tex.length / 28),
  table: (rows) => Math.min(14, 3 + 1.1 * rows),
  diagram: (lines) => Math.min(14, 4 + 0.6 * lines),
  rule: 0.4,
  unreadable: 2.5,
  code: (lines) => Math.min(9, 2.5 + 0.45 * lines),
};

/**
 * @param {string} u
 * @param {Run[]} runs
 * @param {number} pauseSec
 * @param {string} [prefix] Words spoken before the runs but not shown, such as a list number.
 * @returns {BlockPart}
 */
function speech(u, runs, pauseSec, prefix = '') {
  const spoken = [prefix, spokenOf(runs)].filter(Boolean).join(' ');
  if (!/[\p{L}\p{N}]/u.test(spoken)) {
    return { u, kind: 'hold', display: '', spoken: '', runs, holdSec: HOLD.unreadable, pauseSec: 0 };
  }
  return { u, kind: 'speech', display: displayOf(runs), spoken, runs, pauseSec };
}

/** A displayed equation as a sentence, so a voice ends it as one. */
const voiced = (words) => (/[.!?]$/.test(words) ? words : `${words}.`);

/** How equations and tables are treated when the user has not said. */
const READ = { equations: 'read', tables: 'read' };

/**
 * @param {Block} block
 * @param {{ equations?: string, tables?: string }} [reading] The user's choices (`reading` in the settings).
 * @returns {BlockPart[]}
 */
export function blockParts(block, reading = READ) {
  const id = block.id;
  switch (block.kind) {
    case 'heading': {
      const pause = block.level === 1 ? PAUSE.documentTitle : block.level === 2 ? PAUSE.chapterHeading : PAUSE.heading;
      return [speech(`${id}:0`, flatten(block.inlines), pause)];
    }
    case 'paragraph': {
      const parts = sentences(flatten(block.inlines)).map((runs, i) => speech(`${id}:${i}`, runs, PAUSE.sentence));
      if (parts.length) parts[parts.length - 1].pauseSec = PAUSE.paragraph;
      return parts;
    }
    case 'list': {
      /** @type {BlockPart[]} */
      const parts = [];
      block.items.forEach((item, li) => {
        const cut = sentences(flatten(item.inlines));
        cut.forEach((runs, k) => {
          const prefix = k === 0 && block.ordered ? spokenMarker(item.marker) : '';
          const part = speech(`${id}:${parts.length}`, runs, k === cut.length - 1 ? PAUSE.listItem : PAUSE.sentence, prefix);
          part.li = li;
          parts.push(part);
        });
      });
      if (parts.length) parts[parts.length - 1].pauseSec = PAUSE.list;
      return parts;
    }
    case 'math': {
      if (reading.equations === 'show') return [{ u: `${id}:0`, kind: 'hold', display: 'Equation', spoken: '', holdSec: HOLD.equation(block.tex), pauseSec: 0 }];
      const spoken = speakMath(block.tex);
      if (!spoken) return [{ u: `${id}:0`, kind: 'hold', display: '', spoken: '', holdSec: HOLD.unreadable, pauseSec: 0 }];
      return [{ u: `${id}:0`, kind: 'speech', display: spoken, spoken: voiced(speakMath(block.tex, { phrased: true })), pauseSec: PAUSE.math }];
    }
    case 'table': {
      if (reading.tables === 'show') {
        if (!block.rows.length && !block.head.length) return [];
        return [{ u: `${id}:0`, kind: 'hold', display: 'Table', spoken: '', holdSec: HOLD.table(block.rows.length), pauseSec: 0 }];
      }
      const heads = block.head.map((cell) => spokenOf(flatten(cell)));
      return block.rows.map((row, r) => {
        // The first row names every column. After it, a first cell in words names its own row, so
        // its column is not named again; in a table of two columns the second then needs no name.
        const texts = row.map((cell) => spokenOf(flatten(cell)));
        const named = r > 0 && /\p{L}{3}/u.test(texts[0] ?? '');
        const cells = texts.map((text, c) => (!text ? '' : !heads[c] || (named && (c === 0 || texts.length === 2)) ? text : `${heads[c]}: ${text}`));
        const content = cells.filter(Boolean).join(named && cells.length === 2 ? ': ' : '; ');
        if (!/[\p{L}\p{N}]/u.test(content)) return /** @type {BlockPart} */ ({ u: `${id}:${r}`, kind: 'hold', display: '', spoken: '', holdSec: PAUSE.tableRow, pauseSec: 0, row: r });
        const spoken = content + '.';
        return /** @type {BlockPart} */ ({ u: `${id}:${r}`, kind: 'speech', display: spoken, spoken, pauseSec: PAUSE.tableRow, row: r });
      });
    }
    case 'quote': {
      /** @type {BlockPart[]} */
      const parts = [];
      if (block.title?.length) {
        const part = speech(`${id}:t`, flatten(block.title), PAUSE.heading);
        part.title = true;
        parts.push(part);
      }
      for (const child of block.children) {
        for (const part of blockParts(child, reading)) parts.push({ ...part, child: part.child ?? child.id });
      }
      return parts;
    }
    case 'code': {
      const diagram = block.lang === 'mermaid';
      const lines = block.text.split('\n').length;
      const holdSec = diagram ? HOLD.diagram(lines) : HOLD.code(lines);
      return [{ u: `${id}:0`, kind: 'hold', display: diagram ? 'Diagram' : `Code${block.lang ? ` (${block.lang})` : ''}`, spoken: '', holdSec, pauseSec: 0 }];
    }
    case 'figure':
      return [{ u: `${id}:0`, kind: 'hold', display: block.alt ? `Figure: ${block.alt}` : 'Figure', spoken: '', holdSec: HOLD.figure, pauseSec: 0 }];
    case 'rule':
      return [{ u: `${id}:0`, kind: 'hold', display: '', spoken: '', holdSec: HOLD.rule, pauseSec: 0 }];
  }
}

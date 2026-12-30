// @ts-check
/**
 * Stage 4, direct: a `Doc` and its `Timeline` become a `Plan`, the list of scenes the player draws.
 *
 * The rules are fixed and small, so the same document always gives the same video:
 *   - the document's title gets the stage to itself;
 *   - each chapter heading gets the stage to itself, then names the column that follows;
 *   - a figure too tall for the column gets the stage to itself, then stays beside the block
 *     after it (and its caption) while that is read;
 *   - a diagram gets the stage to itself for as long as it is held;
 *   - a column holds one visual idea, or the entire chapter in continuous reading mode.
 *
 * Chapters are the level-2 headings. A file that uses several level-1 headings as its sections
 * has those as chapters instead.
 */
import { chapterLevelOf } from '../ingest/leave-out.js';
import { plain } from '../ingest/markdown.js';
import { blockParts } from '../speech/parts.js';
import { WIDE, blockHtml, esc, runsHtml } from './html.js';
import { LOOK, resolveLook } from './look.js';
import { flatten } from '../speech/runs.js';

/** @typedef {import('../types').Doc} Doc */
/** @typedef {import('../types').Timeline} Timeline */
/** @typedef {import('../types').Plan} Plan */
/** @typedef {import('../types').Scene} Scene */
/** @typedef {import('../types').ColumnScene} ColumnScene */
/** @typedef {import('../types').Chapter} Chapter */

/** What may be read in the narrow column beside a figure. */
const BESIDE = new Set(['paragraph', 'list']);
/** A paragraph wholly in italics after a figure is its caption. */
const isCaption = (block) => block.kind === 'paragraph' && block.inlines.length > 0 && block.inlines.every((n) => n.t === 'em' || (n.t === 'text' && !n.v.trim()) || n.t === 'break');

const OWN_NUMBER = /^((part|chapter|section|lecture|unit|step|week|day|module)\s+\w+|\d+)[.:)]?\s/i;

/**
 * @param {Doc} doc
 * @param {Timeline} timeline
 * @param {{ stage: { width: number, height: number, fps: number },
 *           assetUrl: (absolutePath: string) => string, audioUrl?: string, chapterLevel?: number,
 *           reading?: { equations?: string, tables?: string },
 *           look?: Partial<import('./look.js').LookSettings>, theme?: import('./themes.js').Theme }} opts
 *   `reading` must be the choices the script was built with; `look` is the user's look settings
 *   and `theme` the theme they name.
 * @returns {Plan}
 */
export function buildPlan(doc, timeline, opts) {
  const look = resolveLook(opts.look, opts.theme);
  const cards = opts.look?.chapterCards ?? LOOK.chapterCards;
  const cue = new Map(timeline.cues.map((c) => [c.utteranceId, c]));
  const chapterLevel = opts.chapterLevel ?? chapterLevelOf(doc.blocks);

  /** @type {Chapter[]} */
  const chapters = [{ title: doc.source.title, start: 0, hue: 0 }];
  /** @type {Scene[]} */
  const scenes = [];
  /** @type {ColumnScene | null} */
  let column = null;
  /** The figure scene still taking the text that follows it, and how many blocks it has room for. @type {import('../types').FigureScene | null} */
  let beside = null;
  let room = 0;
  let chapterNumber = 0;
  const ownStage = (opts.look?.figures ?? LOOK.figures) === 'stage';

  for (const block of doc.blocks) {
    const parts = blockParts(block, opts.reading)
      .map((p) => ({ u: p.u, cue: cue.get(p.u) }))
      .filter((p) => p.cue)
      .map((p) => ({ u: p.u, start: /** @type {any} */ (p.cue).start, end: /** @type {any} */ (p.cue).end }));
    if (!parts.length) continue;
    const start = parts[0].start;

    const isDocumentTitle = block.kind === 'heading' && block.level === 1 && chapterLevel === 2;
    const isChapter = block.kind === 'heading' && block.level === chapterLevel;

    if (block.kind === 'heading' && (isDocumentTitle || isChapter)) {
      beside = null;
      const html = runsHtml(flatten(block.inlines));
      if (isChapter) {
        chapterNumber++;
        // The first chapter replaces the placeholder when nothing came before it.
        if (scenes.length === 0) chapters.length = 0;
        chapters.push({ title: plain(block.inlines).trim(), start, hue: 0 });
      }
      column = null;
      if (isDocumentTitle || cards) {
        scenes.push({
          kind: 'title',
          role: isChapter ? 'chapter' : 'document',
          number: isChapter ? chapterNumber : undefined,
          html,
          note: isChapter && block.note ? runsHtml(flatten(block.note)) : undefined,
          start,
          end: start,
          chapter: chapters.length - 1,
        });
        continue;
      }
      // Without chapter cards the heading opens the chapter's column as its first line.
    }

    // A wide figure is shown whole in the column, with text still in view. A diagram is drawn by
    // the player, which fits it to the stage; nothing is read beside it.
    const diagram = block.kind === 'code' && block.lang === 'mermaid';
    if (ownStage && (diagram || (block.kind === 'figure' && block.found && (block.aspect ?? WIDE) < WIDE))) {
      const { kind, html } = blockHtml(block, opts.assetUrl, opts.reading);
      beside = { kind: 'figure', head: chapters[chapters.length - 1].title, items: [{ id: block.id, kind: /** @type {any} */ (kind), html, parts }], start, end: start, chapter: chapters.length - 1 };
      room = diagram ? 0 : 1;
      column = null;
      scenes.push(beside);
      continue;
    }
    if (beside && room > 0 && BESIDE.has(block.kind)) {
      const { kind, html } = blockHtml(block, opts.assetUrl, opts.reading);
      beside.items.push({ id: block.id, kind: /** @type {any} */ (kind), html, parts });
      // A caption does not use up the room: the paragraph after it is about the figure too.
      if (!(isCaption(block) && beside.items.length === 2)) room--;
      continue;
    }
    beside = null;

    // A heading opens the next shot. Keep the explanation immediately after an
    // equation in its frame, and the lead-in to a comparison above its columns.
    const previous = column?.items.at(-1);
    if (look.composition === 'scenes' && previous && previous.kind !== 'heading'
        && !(previous.kind === 'math' && block.kind === 'paragraph')
        && !(previous.kind === 'paragraph' && block.kind === 'list' && column?.items.length === 1 && previous.parts.length === 1 && previous.html.length < 1300)) {
      column = null;
    }
    if (!column) {
      column = { kind: 'column', head: chapters[chapters.length - 1].title, items: [], start, end: start, chapter: chapters.length - 1 };
      scenes.push(column);
    }
    const { kind, html } = blockHtml(block, opts.assetUrl, opts.reading);
    // A chapter heading set in the column (chapter cards off) is styled as the chapter's title.
    const shown = isChapter ? html.replace('class="b b-heading', 'class="b b-heading chapter') : html;
    column.items.push({ id: block.id, kind: /** @type {any} */ (kind), html: shown, parts });
  }

  if (!scenes.length) {
    scenes.push({ kind: 'title', role: 'document', html: esc(doc.source.title), start: 0, end: timeline.duration, chapter: 0 });
  }

  // Headings that carry their own numbering ("Part 2.", "3. Results") are not numbered again.
  if (chapters.some((c) => OWN_NUMBER.test(c.title))) for (const scene of scenes) if (scene.kind === 'title') scene.number = undefined;

  // Scenes tile the whole duration; chapters start at zero and spread along the colour ramp.
  scenes[0].start = 0;
  for (let i = 0; i < scenes.length; i++) scenes[i].end = i + 1 < scenes.length ? scenes[i + 1].start : timeline.duration;
  chapters[0].start = 0;
  chapters.forEach((c, i) => (c.hue = chapters.length > 1 ? i / (chapters.length - 1) : 0));

  return {
    version: 1,
    title: doc.source.title,
    stage: opts.stage,
    look,
    duration: timeline.duration,
    audio: timeline.mode === 'voiced' ? opts.audioUrl : undefined,
    mode: timeline.mode,
    chapters,
    scenes,
  };
}

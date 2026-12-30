/**
 * Rhapsode's data contracts.
 *
 * A document moves through five stages. Each stage reads the artifacts before it and writes one
 * JSON artifact of its own, so any stage can be re-run, inspected or replaced on its own:
 *
 *   file.md ──ingest──▶ Doc ──speech──▶ Script ──voice──▶ Timeline ──direct──▶ Plan ──render──▶ video
 *
 * All times are seconds on one clock: the narration audio. A frame's time is frame / fps.
 */

// ───────────────────────────── Doc: what the Markdown says ─────────────────────────────

export interface Doc {
  version: 1;
  source: {
    /** Absolute path of the Markdown file. */
    path: string;
    /** Folder that relative links and embeds resolve against. */
    dir: string;
    sha256: string;
    /** First level-1 heading, else the front-matter title, else the file name. */
    title: string;
  };
  /** Front matter, when it parses as simple `key: value` pairs. */
  meta: Record<string, string>;
  /** Blocks in source order. Nesting exists only inside lists, quotes and callouts. */
  blocks: Block[];
  /** Problems found while reading, shown to the owner rather than thrown. */
  warnings: string[];
}

export type Block =
  | HeadingBlock
  | ParagraphBlock
  | ListBlock
  | MathBlock
  | CodeBlock
  | FigureBlock
  | TableBlock
  | QuoteBlock
  | RuleBlock;

interface BlockBase {
  /**
   * Stable id: a hash of the block's kind and text, plus a counter for repeats. It survives edits
   * elsewhere in the file, so cached audio and per-block choices stay attached.
   */
  id: string;
  /** Zero-based [first, last+1) source lines. */
  lines: [number, number];
}

export interface HeadingBlock extends BlockBase {
  kind: 'heading';
  level: 1 | 2 | 3 | 4 | 5 | 6;
  inlines: Inline[];
  /** A cross-reference that stood under a chapter heading, shown on the chapter's card and not read. */
  note?: Inline[];
}

export interface ParagraphBlock extends BlockBase {
  kind: 'paragraph';
  inlines: Inline[];
}

export interface ListBlock extends BlockBase {
  kind: 'list';
  ordered: boolean;
  /** Items flattened in reading order; `depth` 0 is the outermost level. */
  items: ListItem[];
}

export interface ListItem {
  depth: number;
  /** "1.", "2." for ordered items; empty for bullets. */
  marker: string;
  /** Task-list state, when the item is `- [ ]` or `- [x]`. */
  checked?: boolean;
  inlines: Inline[];
}

export interface MathBlock extends BlockBase {
  kind: 'math';
  tex: string;
}

export interface CodeBlock extends BlockBase {
  kind: 'code';
  /** Info string, lower case. `mermaid` marks a diagram. */
  lang: string;
  text: string;
}

export interface FigureBlock extends BlockBase {
  kind: 'figure';
  /** Absolute path when the file was found, else the reference as written. */
  src: string;
  found: boolean;
  alt: string;
  /** Width in pixels asked for by `![[file|760]]`, when given. */
  width?: number;
  /** Width divided by height, when the file says. */
  aspect?: number;
  /** An SVG drawn in dark ink for a white page, when whoever found the file has already looked. */
  darkInk?: boolean;
}

export interface TableBlock extends BlockBase {
  kind: 'table';
  head: Inline[][];
  rows: Inline[][][];
  align: ('left' | 'center' | 'right' | null)[];
}

export interface QuoteBlock extends BlockBase {
  kind: 'quote';
  /** Obsidian callout type (`note`, `warning`, ...) when the quote starts with `[!type]`. */
  callout?: string;
  title?: Inline[];
  children: Block[];
}

export interface RuleBlock extends BlockBase {
  kind: 'rule';
}

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'em' | 'strong' | 'mark' | 'del'; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'math'; tex: string }
  | { t: 'link'; href: string; c: Inline[] }
  /** `[[target|shown text]]`. `c` holds the shown text. */
  | { t: 'wikilink'; target: string; c: Inline[] }
  | { t: 'break' };

// ───────────────────────────── Script: what is said ─────────────────────────────

export interface Script {
  version: 1;
  docSha: string;
  utterances: Utterance[];
}

/** One unit handed to a voice engine: usually a sentence, a heading or a list item. */
export interface Utterance {
  /** `${blockId}:${n}`. Also the `data-u` attribute of its span on the stage. */
  id: string;
  blockId: string;
  /**
   * `speech` is sent to the engine. `hold` is silence with something to look at (a figure, code),
   * lasting `holdSec`.
   */
  kind: 'speech' | 'hold';
  /** The words as written, for captions. Empty for holds. */
  display: string;
  /** The words as spoken: maths read out, symbols named, pronunciations applied. */
  spoken: string;
  /** Set when the owner has reworded this utterance: what the file would have had spoken. */
  written?: string;
  /** Silence after this utterance, in seconds. */
  pauseSec: number;
  holdSec?: number;
}

// ───────────────────────────── Timeline: when it is said ─────────────────────────────

export interface Timeline {
  version: 1;
  /** `draft` timelines are estimated from word counts and have no audio. */
  mode: 'draft' | 'voiced';
  /** Hash of the script this timeline was made for; a voiced timeline is stale once it differs. */
  scriptHash?: string;
  /** Identifies this recording, including changes to pronunciations or loudness. */
  audioVersion?: string;
  engine?: { id: string; voice: string; speed: number };
  /** Narration file, when voiced. 48 kHz mono WAV, loudness normalised. */
  audio?: string;
  duration: number;
  cues: Cue[];
}

export interface Cue {
  utteranceId: string;
  blockId: string;
  start: number;
  end: number;
}

// ───────────────────────────── Plan: what is shown ─────────────────────────────

/** Everything the player needs. The player draws `Plan` at time t and nothing else. */
export interface Plan {
  version: 1;
  title: string;
  stage: { width: number; height: number; fps: number };
  /** The owner's look settings as numbers. See src/direct/look.js. */
  look: Look;
  duration: number;
  /** Set when the timeline is voiced. A URL the player can load. */
  audio?: string;
  mode: 'draft' | 'voiced';
  chapters: Chapter[];
  /** Scenes in order. Their time ranges tile [0, duration). */
  scenes: Scene[];
}

export interface Look {
  composition?: 'scenes' | 'scroll';
  /** The theme's id: the player loads `/themes/<id>/theme.css`. See src/direct/themes.js. */
  theme: string;
  /** Scale of the text in the reading column. */
  size: number;
  /** The reading typeface: the theme's own, or its serif or sans. */
  face: 'theme' | 'serif' | 'sans';
  /** The colour ramp: a chapter's hue is `from + span * h`, at this chroma and lightness. */
  from: number;
  span: number;
  chroma: number;
  light: number;
  /** Opacity of text the voice has not reached yet. 0 hides it. */
  ahead: number;
  /** Opacity of text, of equations and code, and of figures, once read. */
  dim: [number, number, number];
  /** Whether the chapter rail and the running head are drawn. */
  rail: boolean;
  head: boolean;
  /** The small line under the document title. */
  under: 'facts' | 'words' | 'none';
  underWords: string;
}

export interface Chapter {
  title: string;
  start: number;
  /** Position on the colour ramp, 0 to 1. */
  hue: number;
}

export type Scene = TitleScene | ColumnScene | FigureScene;

interface SceneBase {
  start: number;
  end: number;
  /** Index into `chapters`. */
  chapter: number;
}

/** A heading alone on the stage: the document title, or the start of a chapter. */
export interface TitleScene extends SceneBase {
  kind: 'title';
  /** `document` for the first level-1 heading, `chapter` for the headings that open chapters. */
  role: 'document' | 'chapter';
  /** Chapter number shown beside a chapter title. */
  number?: number;
  html: string;
  /** A chapter's cross-reference, shown small under its title. */
  note?: string;
  /** Running head text for a document title: the file's folder, for instance. */
  kicker?: string;
}

/** A reading column: blocks appear as they are spoken and scroll up as the column fills. */
export interface ColumnScene extends SceneBase {
  kind: 'column';
  /** Chapter title shown small above the column. */
  head: string;
  items: Item[];
}

/**
 * A figure with the stage to itself while it is first looked at, then kept beside the text that
 * follows it. The first item is the figure; the rest are read in a narrow column at its right.
 * A diagram has the stage to itself for as long as it is held, and nothing is read beside it.
 */
export interface FigureScene extends SceneBase {
  kind: 'figure';
  head: string;
  items: Item[];
}

/** One block on the stage. */
export interface Item {
  id: string;
  kind: Block['kind'] | 'diagram';
  /** Ready-to-insert HTML. Spoken parts are wrapped in `<span class="u" data-u="...">`. */
  html: string;
  /** Windows in which each part of this block is being spoken, in order. */
  parts: Part[];
}

export interface Part {
  /** Utterance id, matching a `data-u` attribute inside `html` (or the item itself). */
  u: string;
  start: number;
  end: number;
}

// ───────────────────────────── Voice engines ─────────────────────────────

/**
 * `engine.json`. An engine is a folder holding this file, in `engines/` in the repository or in
 * `~/.config/rhapsode/engines/`. See docs/ENGINES.md.
 */
export interface EngineManifest {
  /** Folder name; set by the loader. */
  id: string;
  name: string;
  description?: string;
  /** How good it sounds, for `auto`: the highest that can run is used. Absent or 0 is never used by `auto`. */
  rank?: number;
  /**
   * `command`: one process per utterance.
   * `batch`: one process per job, which keeps the model loaded.
   * `http-openai`: a server with `POST /v1/audio/speech`.
   */
  kind: 'command' | 'batch' | 'http-openai';
  /** Fixed voices, or where to find them. */
  voices?: VoiceInfo[];
  voicesFrom?: { glob: string };
  defaultVoice?: string;
  /** Set pace after synthesis for engines with no native rate control. */
  pace?: 'atempo';
  /** Substitutions written to the engine before text is sent: spoken-form fixes for this voice. */
  lexicon?: string;
  /** Environment for the engine's process, such as CUDA_VISIBLE_DEVICES. */
  env?: Record<string, string>;
  /**
   * `batch`: graphics cards that share one job, by the names the driver gives them, or `all`. Each
   * runs its own worker. Absent leaves the choice to the engine and to `env`.
   */
  cards?: 'all' | string[];
  /** Graphics memory the model needs, in MiB. With less than this on every card it cannot run. */
  memoryMiB?: number;
  /** `command` and `http-openai`: sentences spoken at once. 3 for a program, 1 for a server. */
  parallel?: number;
  /** `command` and `batch`: argv with {placeholders}. */
  command?: string[];
  cwd?: string;
  /** `command`: where the text goes. */
  input?: 'stdin' | 'arg';
  /** A file or program that must exist for the engine to be usable. */
  requires?: string[];
  /** A command that exits 0 when the engine can run now, such as `["nvidia-smi"]`. */
  check?: string[];
  /** `http-openai`. */
  baseUrl?: string;
  model?: string;
  headers?: Record<string, string>;
  /** Free-form settings passed through to the engine. */
  options?: Record<string, unknown>;
}

export interface VoiceInfo {
  id: string;
  name: string;
  /** Extra values usable as {voice.key} placeholders, such as a model path. */
  [key: string]: unknown;
}

export interface SynthItem {
  /** Cache key; the engine writes `${out}`. */
  key: string;
  text: string;
  out: string;
}

export interface SynthJob {
  voice: VoiceInfo;
  speed: number;
  items: SynthItem[];
}

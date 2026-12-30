// @ts-check
/**
 * Changing the settings from the studio.
 *
 * `config.js` reads the settings; this module is the only writer. Every value the studio sends is
 * checked against the lists below before it reaches `config.json`, so the file cannot be filled
 * with values the pipeline does not understand. A setting the studio may change is one named here.
 *
 * Per-document choices (chapters left out, sentences reworded) live beside the settings, one
 * small file per document, because the cache may be emptied at any time and these must survive.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CONFIG_DIR, GROUPS, defaultConfig, ensureDir, expand, isForbidden, loadConfig } from './config.js';
import { RAMPS } from './direct/look.js';
import { OWN_THEMES, listThemes, themeOf } from './direct/themes.js';
import { ENCODERS } from './render/encoders.js';

/** Settings with a fixed set of values. */
const CHOICES = {
  'reading.equations': ['read', 'show'],
  'reading.tables': ['read', 'show', 'omit'],
  'reading.code': ['show', 'omit'],
  'reading.figures': ['show', 'omit'],
  'reading.quotes': ['read', 'omit'],
  'reading.references': ['card', 'read'],
  'look.composition': ['scenes', 'scroll'],
  'look.face': ['theme', 'serif', 'sans'],
  'look.ramp': ['theme', ...Object.keys(RAMPS)],
  'look.ahead': ['hidden', 'faint'],
  'look.after': ['dimmed', 'bright', 'faint'],
  'look.under': ['facts', 'words', 'none'],
  'look.figures': ['stage', 'column'],
  'output.height': [720, 1080, 1440, 2160],
  'output.encoder': ['auto', ...Object.keys(ENCODERS)],
  'output.quality': ['small', 'standard', 'fine'],
  'output.loudness': [-19, -16, -14],
  'stage.fps': [30, 60],
};
/** Numbers, with the range they are kept in. */
const RANGES = { 'reading.pauses': [0.5, 2], 'reading.holds': [0.5, 2.5], 'look.size': [0.8, 1.3], speed: [0.5, 2] };
const SWITCHES = ['look.chapterCards', 'look.rail', 'look.head', 'output.captionTrack', 'output.page', 'output.audio', 'output.captions', 'output.chapters', 'output.transcript'];
const TEXTS = ['look.underWords', 'engine', 'voice'];
const FOLDERS = ['outputDir'];
const LISTS = ['reading.omitSections'];
const FOLDER_LISTS = ['libraryRoots'];

class SettingError extends Error {}

function folder(value, name) {
  const dir = expand(String(value).trim());
  if (!path.isAbsolute(dir)) throw new SettingError(`${name}: give a full path.`);
  if (isForbidden(dir)) throw new SettingError(`${dir} is a folder Rhapsode has been told not to read.`);
  return path.resolve(dir);
}

/** One value, checked. Throws a message meant for the user when it does not fit. */
function checked(name, value) {
  if (name === 'look.theme') {
    // Themes are folders, so what may be chosen is whatever is there now.
    const hit = listThemes().themes.find((t) => t.id === String(value));
    if (!hit) throw new SettingError(`There is no theme named "${value}".`);
    return hit.id;
  }
  if (name in CHOICES) {
    const hit = CHOICES[name].find((c) => String(c) === String(value));
    if (hit === undefined) throw new SettingError(`${name} cannot be "${value}".`);
    return hit;
  }
  if (name in RANGES) {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new SettingError(`${name} must be a number.`);
    const [lo, hi] = RANGES[name];
    return Math.round(Math.min(hi, Math.max(lo, n)) * 100) / 100;
  }
  if (SWITCHES.includes(name)) return Boolean(value);
  if (TEXTS.includes(name)) return String(value).slice(0, 200);
  if (FOLDERS.includes(name)) return folder(value, name);
  if (LISTS.includes(name)) return [...new Set((Array.isArray(value) ? value : String(value).split(',')).map((v) => String(v).trim()).filter(Boolean))].slice(0, 60);
  if (FOLDER_LISTS.includes(name)) {
    if (!Array.isArray(value)) throw new SettingError(`${name} must be a list of folders.`);
    return [...new Set(value.map((v) => folder(v, name)))];
  }
  throw new SettingError(`"${name}" is not a setting the studio can change.`);
}

function userFile() {
  const file = path.join(CONFIG_DIR, 'config.json');
  return { file, data: existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {} };
}

/**
 * Applies changes, given as `{ "look.size": 1.1, "reading.tables": "show" }`, and saves them.
 * Only what the user has changed is written; everything else keeps following the defaults.
 * @param {Record<string, unknown>} changes
 */
export function saveSettings(changes) {
  const { file, data } = userFile();
  for (const [name, value] of Object.entries(changes)) {
    const clean = checked(name, value);
    const [group, key] = name.split('.');
    if (key === undefined) data[group] = clean;
    else {
      if (!GROUPS.includes(/** @type {any} */ (group))) throw new SettingError(`"${name}" is not a setting.`);
      data[group] = { ...(data[group] ?? {}), [key]: clean };
    }
  }
  ensureDir(CONFIG_DIR);
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
  return loadConfig();
}

/**
 * What the studio needs to draw its settings: the values now, the defaults, the themes and the
 * colour ramps. The ramps are given as the studio draws them, on black; the chosen theme's own
 * ramp comes first, under the name `theme`.
 */
export function describeSettings() {
  const { forbiddenPaths, skipDirs, browser, ...settings } = loadConfig();
  const { forbiddenPaths: f, skipDirs: s, browser: b, ...defaults } = defaultConfig();
  const { themes, problems } = listThemes();
  const { theme, problem } = themeOf(settings.look.theme);
  const own = { name: 'Theme’s own', from: theme.ramp.from, span: theme.ramp.span, chroma: theme.ramp.chroma ? RAMPS.spectrum.chroma : 0, light: theme.ramp.chroma ? RAMPS.spectrum.light : RAMPS.ink.light };
  return {
    settings,
    defaults,
    ramps: { theme: own, ...RAMPS },
    themes: themes.map(({ id, name, tagline, description, author, own: mine, preview }) => ({ id, name, tagline, description, author, own: mine, preview: preview ? `/themes/${id}/${preview}` : null })),
    theme: { id: theme.id, problem: problem ?? null, unread: problems },
    folders: { settings: CONFIG_DIR, engines: path.join(CONFIG_DIR, 'engines'), stageCss: path.join(CONFIG_DIR, 'stage.css'), themes: OWN_THEMES },
  };
}

export const isSettingError = (err) => err instanceof SettingError;

// ───────────────────────────── Files opened lately ─────────────────────────────

const RECENT = path.join(CONFIG_DIR, 'recent.json');

/** Files opened in the studio, latest first, that are still there. @returns {{ path: string, title: string, at: number }[]} */
export function recentFiles() {
  try {
    const list = JSON.parse(readFileSync(RECENT, 'utf8'));
    return Array.isArray(list) ? list.filter((r) => typeof r?.path === 'string' && existsSync(r.path)) : [];
  } catch {
    return [];
  }
}

export function noteOpened(file, title) {
  const list = [{ path: file, title, at: Date.now() }, ...recentFiles().filter((r) => r.path !== file)].slice(0, 40);
  ensureDir(CONFIG_DIR);
  writeFileSync(RECENT, JSON.stringify(list, null, 1) + '\n');
}

// ───────────────────────────── One document's own choices ─────────────────────────────

/**
 * @typedef {Object} Own
 * @property {string[]} omit  Titles of chapters left out of this document.
 * @property {string[]} skip  Ids of single blocks left out of this document.
 * @property {Record<string, { was: string | null, say: string }>} says  Utterance id to the words spoken in place of the file's, with the file's wording they replaced.
 */

const ownFile = (key) => path.join(CONFIG_DIR, 'documents', `${key}.json`);

/** @returns {Own} */
export function loadOwn(key) {
  try {
    const data = JSON.parse(readFileSync(ownFile(key), 'utf8'));
    /** @type {Own['says']} */
    const says = {};
    for (const [id, entry] of Object.entries(data.says && typeof data.says === 'object' ? data.says : {})) {
      if (entry && typeof entry === 'object' && typeof entry.say === 'string') says[id] = { was: typeof entry.was === 'string' ? entry.was : null, say: entry.say };
    }
    return { omit: Array.isArray(data.omit) ? data.omit.map(String) : [], skip: Array.isArray(data.skip) ? data.skip.map(String) : [], says };
  } catch {
    return { omit: [], skip: [], says: {} };
  }
}

/**
 * @param {string} key
 * @param {string} file The Markdown file, recorded so the choices can be traced back to it.
 * @param {{ omit?: unknown, skip?: unknown, says?: unknown }} changes `says` entries are merged; an empty string restores the file's words.
 * @param {Record<string, string>} [written] The file's own wording of each sentence, by id. It is kept
 *   beside the replacement, so that after the file is edited the replacement is used only where
 *   the sentence it was written for still stands.
 * @returns {Own}
 */
export function saveOwn(key, file, changes, written = {}) {
  const own = loadOwn(key);
  if (changes.omit !== undefined) {
    if (!Array.isArray(changes.omit)) throw new SettingError('omit must be a list of chapter titles.');
    own.omit = [...new Set(changes.omit.map((t) => String(t).trim()).filter(Boolean))];
  }
  if (changes.skip !== undefined) {
    if (!Array.isArray(changes.skip)) throw new SettingError('skip must be a list of block ids.');
    own.skip = [...new Set(changes.skip.map(String).filter((id) => /^[\w:.-]{1,80}$/.test(id)))];
  }
  if (changes.says !== undefined) {
    if (!changes.says || typeof changes.says !== 'object') throw new SettingError('says must map sentences to words.');
    for (const [id, words] of Object.entries(changes.says)) {
      const text = String(words ?? '').replace(/\s+/g, ' ').trim().slice(0, 2000);
      if (text) own.says[id] = { was: written[id] ?? null, say: text };
      else delete own.says[id];
    }
  }
  ensureDir(path.dirname(ownFile(key)));
  writeFileSync(ownFile(key), JSON.stringify({ file, ...own }, null, 2) + '\n');
  return own;
}

// @ts-check
/**
 * Where Rhapsode keeps things, and the user's settings.
 *
 *   ~/.config/rhapsode/config.json   settings (all optional; the studio writes them through src/settings.js)
 *   ~/.config/rhapsode/documents/    per-document choices: chapters left out, sentences reworded
 *   ~/.config/rhapsode/themes/       the user's own themes for the stage, one folder each
 *   ~/.config/rhapsode/stage.css     the user's own styles for the stage, loaded after the theme's
 *   ~/.config/rhapsode/engines/      voice engines added by the user
 *   ~/.config/rhapsode/lexicon.tsv   pronunciations applied to every voice
 *   ~/.cache/rhapsode/               audio cache and per-document work files (safe to remove)
 *   ~/Videos/Rhapsode/               finished videos
 */
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import { LOOK } from './direct/look.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const HOME = os.homedir();

export const CONFIG_DIR = process.env.RHAPSODE_CONFIG ?? path.join(HOME, '.config', 'rhapsode');
export const CACHE_DIR = process.env.RHAPSODE_CACHE ?? path.join(HOME, '.cache', 'rhapsode');

const DEFAULTS = {
  /** Finished videos go here, one folder per document. */
  outputDir: path.join(HOME, 'Videos', 'Rhapsode'),
  /** Folders the library lists Markdown files from. */
  libraryRoots: [path.join(HOME, 'Documents'), path.join(HOME, 'Desktop'), path.join(HOME, 'Downloads')],
  /** Folder names never entered while listing. */
  skipDirs: ['node_modules', 'target', 'dist', 'build', '__pycache__', 'site-packages', 'vendor', 'Trash'],
  /** Absolute paths never entered or read. */
  forbiddenPaths: [],
  /** `auto` uses the best engine that can run. Naming an engine uses it even when another is better. */
  engine: 'auto',
  voice: '',
  speed: 1,
  /** Chrome or Chromium used to draw frames. Empty means look for an installed one. */
  browser: '',
  stage: { width: 1920, height: 1080, fps: 30 },
  /** How the file becomes speech. Choices and their meanings are in src/settings.js. */
  reading: { equations: 'read', tables: 'read', code: 'show', figures: 'show', quotes: 'read', references: 'card', pauses: 1, holds: 1, omitSections: [] },
  /** How the stage looks. Resolved into numbers for the player by src/direct/look.js. */
  look: LOOK,
  /** What is written, and how it is encoded. */
  output: { height: 1080, encoder: 'auto', quality: 'standard', loudness: -16, captionTrack: true, page: true, audio: true, captions: true, chapters: true, transcript: true },
};

/** Settings that are groups of values, merged key by key with the defaults. */
export const GROUPS = /** @type {const} */ (['stage', 'reading', 'look', 'output']);

/** @typedef {typeof DEFAULTS} Config */

/** @returns {Config} */
export function loadConfig() {
  const file = path.join(CONFIG_DIR, 'config.json');
  let user = {};
  if (existsSync(file)) {
    try {
      user = JSON.parse(readFileSync(file, 'utf8'));
    } catch (err) {
      throw new Error(`${file} is not valid JSON: ${/** @type {Error} */ (err).message}`);
    }
  }
  const config = { ...DEFAULTS, ...user };
  for (const group of GROUPS) config[group] = /** @type {any} */ ({ ...DEFAULTS[group], ...(/** @type {any} */ (user)[group] ?? {}) });
  return config;
}

/** The settings as they are before the user changes any. */
export const defaultConfig = () => structuredClone(DEFAULTS);

/** True when `p` is inside a path the user has ruled out. */
export function isForbidden(p, config = loadConfig()) {
  const full = path.resolve(p);
  const excluded = (dir) => config.forbiddenPaths.some((f) => dir === f || dir.startsWith(f + path.sep));
  if (excluded(full)) return true;
  // A new output folder can sit below an existing symbolic link.
  let parent = full;
  while (!existsSync(parent) && parent !== path.dirname(parent)) parent = path.dirname(parent);
  try {
    return excluded(path.join(realpathSync.native(parent), path.relative(parent, full)));
  } catch {
    return true;
  }
}

export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Expands a leading `~` and `{root}`. */
export function expand(p) {
  return p.replace(/^~(?=\/|$)/, HOME).replaceAll('{root}', ROOT);
}

export function findBrowser(config = loadConfig()) {
  const candidates = [
    config.browser,
    process.env.RHAPSODE_BROWSER,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/usr/bin/microsoft-edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ...[process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).flatMap((dir) => [`${dir}\\Google\\Chrome\\Application\\chrome.exe`, `${dir}\\Microsoft\\Edge\\Application\\msedge.exe`]),
  ];
  for (const c of candidates) if (c && existsSync(c)) return c;
  throw new Error('No Chrome or Chromium found. Set "browser" in ~/.config/rhapsode/config.json to its path.');
}

// @ts-check
/**
 * Themes: the art direction of the stage.
 *
 * A theme is a folder, as a voice is. It holds a `theme.json` (its name, a line about it, and its
 * own colours) and a `theme.css`, loaded by the player after its own styles and before the user's
 * `stage.css`. The themes that come with Rhapsode are in `themes/`; the user's are in
 * `~/.config/rhapsode/themes/`, and one there with the id of a built-in theme stands in for it.
 * A theme has no script: the player draws a frame from its time alone, and a stylesheet cannot
 * break that. See docs/THEMES.md.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { CONFIG_DIR, ROOT } from '../config.js';
import { DEFAULT_THEME } from './look.js';

/**
 * @typedef {Object} Theme
 * @property {string} id      The folder's name.
 * @property {string} name
 * @property {string} tagline One line, shown under the name.
 * @property {string} description
 * @property {string} author
 * @property {{ from: number, span: number, chroma: number, light: number }} ramp
 *   The theme's own colours, and the strength every other ramp is drawn at on this theme.
 * @property {string} style   The stylesheet, inside the folder.
 * @property {string | null} preview  A picture of the theme, inside the folder, when it has one.
 * @property {string} dir
 * @property {boolean} own    One of the user's, not one that came with Rhapsode.
 */

const BUILT_IN = path.join(ROOT, 'themes');
export const OWN_THEMES = path.join(CONFIG_DIR, 'themes');
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

const number = (value, fallback, lo, hi) => (Number.isFinite(Number(value)) ? Math.min(hi, Math.max(lo, Number(value))) : fallback);

/** Reads one theme folder. @returns {Theme} Throws when the folder is not a theme. */
function read(dir, id, own) {
  const data = JSON.parse(readFileSync(path.join(dir, 'theme.json'), 'utf8'));
  const style = typeof data.style === 'string' ? data.style : 'theme.css';
  if (!existsSync(path.join(dir, style))) throw new Error(`its stylesheet, ${style}, is missing`);
  const preview = typeof data.preview === 'string' ? data.preview : 'preview.jpg';
  const ramp = data.ramp && typeof data.ramp === 'object' ? data.ramp : {};
  return {
    id,
    name: String(data.name ?? id).slice(0, 60),
    tagline: String(data.tagline ?? '').slice(0, 120),
    description: String(data.description ?? '').slice(0, 600),
    author: String(data.author ?? '').slice(0, 80),
    ramp: { from: number(ramp.from, 222, -720, 720), span: number(ramp.span, 216, -720, 720), chroma: number(ramp.chroma, 0.105, 0, 0.4), light: number(ramp.light, 0.84, 0, 1) },
    style,
    preview: existsSync(path.join(dir, preview)) ? preview : null,
    dir,
    own,
  };
}

/**
 * Every theme that can be chosen, the default first, and the folders that could not be read
 * with the reason.
 * @returns {{ themes: Theme[], problems: { id: string, reason: string }[] }}
 */
export function listThemes() {
  /** @type {Map<string, Theme>} */
  const found = new Map();
  /** @type {{ id: string, reason: string }[]} */
  const problems = [];
  for (const [root, own] of /** @type {[string, boolean][]} */ ([[BUILT_IN, false], [OWN_THEMES, true]])) {
    if (!existsSync(root)) continue;
    for (const id of readdirSync(root).sort()) {
      const dir = path.join(root, id);
      if (!ID.test(id) || !statSync(dir).isDirectory() || !existsSync(path.join(dir, 'theme.json'))) continue;
      try {
        found.set(id, read(dir, id, own));
      } catch (err) {
        problems.push({ id, reason: /** @type {Error} */ (err).message });
      }
    }
  }
  const themes = [...found.values()].sort((a, b) => Number(b.id === DEFAULT_THEME) - Number(a.id === DEFAULT_THEME) || Number(a.own) - Number(b.own) || a.name.localeCompare(b.name));
  return { themes, problems };
}

/**
 * The theme with an id, or the default one with the reason the asked one could not be used.
 * @param {string} [id]
 * @returns {{ theme: Theme, problem?: string }}
 */
export function themeOf(id = DEFAULT_THEME) {
  const { themes, problems } = listThemes();
  const hit = themes.find((t) => t.id === id);
  if (hit) return { theme: hit };
  const fallback = themes.find((t) => t.id === DEFAULT_THEME) ?? themes[0];
  if (!fallback) throw new Error(`No theme could be read from ${BUILT_IN}.`);
  const why = problems.find((p) => p.id === id)?.reason;
  return { theme: fallback, problem: `The theme "${id}" could not be used${why ? `: ${why}` : ': there is no such theme'}. ${fallback.name} is used in its place.` };
}

/** A file of a theme, by its path inside the folder, or null when it is not one. */
export function themeFile(id, rel) {
  if (!ID.test(id)) return null;
  const dir = [path.join(OWN_THEMES, id), path.join(BUILT_IN, id)].find((d) => existsSync(path.join(d, 'theme.json')));
  if (!dir) return null;
  const file = path.join(dir, rel);
  return file.startsWith(dir + path.sep) && existsSync(file) && statSync(file).isFile() ? file : null;
}

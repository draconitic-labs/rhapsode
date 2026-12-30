// @ts-check
/**
 * Pronunciations: respellings applied to the spoken text only. Captions keep the real spelling.
 *
 * A lexicon is a tab-separated file, one entry per line:
 *
 *     Euler<TAB>Oiler
 *     /(?<=[A-Za-z])-(?=[A-Za-z])/<TAB> 
 *
 * The first column is a word or phrase (matched whole, case-sensitive when it has a capital) or a
 * /regular expression/. Lines starting with # are comments. `~/.config/rhapsode/lexicon.tsv`
 * applies to every voice; an engine's own `lexicon` file applies to that engine after it.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CONFIG_DIR, ensureDir } from '../config.js';

/** @typedef {{ pattern: RegExp, to: string }[]} Lexicon */

/** @returns {Lexicon} */
export function parseLexicon(text) {
  /** @type {Lexicon} */
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const tab = line.indexOf('\t');
    if (tab === -1) continue;
    const from = line.slice(0, tab);
    const to = line.slice(tab + 1);
    const re = /^\/(.+)\/([a-z]*)$/.exec(from);
    if (re) {
      out.push({ pattern: new RegExp(re[1], re[2].includes('g') ? re[2] : re[2] + 'g'), to });
    } else {
      const escaped = from.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const flags = /[A-Z]/.test(from) ? 'g' : 'gi';
      out.push({ pattern: new RegExp(`(?<![A-Za-z])${escaped}(?![A-Za-z])`, flags), to: to.trim() });
    }
  }
  return out;
}

/** @returns {Lexicon} */
export function loadLexicon(file) {
  return file && existsSync(file) ? parseLexicon(readFileSync(file, 'utf8')) : [];
}

/** The user's lexicon followed by the engine's. */
export function lexiconFor(engineLexiconFile) {
  return [...loadLexicon(path.join(CONFIG_DIR, 'lexicon.tsv')), ...loadLexicon(engineLexiconFile)];
}

/** The user's pronunciation list, the one applied to every voice. */
export const OWN_LEXICON = path.join(CONFIG_DIR, 'lexicon.tsv');

/**
 * A lexicon file as rows for the studio to show: `{ from, to }` for each entry, in order.
 * Comment lines are counted, not returned; `writeEntries` keeps them.
 * @returns {{ entries: { from: string, to: string }[], comments: number }}
 */
export function readEntries(file = OWN_LEXICON) {
  const entries = [];
  let comments = 0;
  if (existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (line.startsWith('#')) comments++;
      const tab = line.indexOf('\t');
      if (!line.trim() || line.startsWith('#') || tab === -1) continue;
      entries.push({ from: line.slice(0, tab), to: line.slice(tab + 1) });
    }
  }
  return { entries, comments };
}

/**
 * Replaces the entries of the user's lexicon. Comment lines already in the file are kept, at
 * the top. An entry that cannot be used (an empty word, a pattern that does not parse) stops
 * the save with a message naming it.
 * @param {{ from: string, to: string }[]} entries
 */
export function writeEntries(entries, file = OWN_LEXICON) {
  const lines = [];
  for (const [i, e] of entries.entries()) {
    const from = String(e?.from ?? '').replace(/[\t\n\r]/g, ' ');
    const to = String(e?.to ?? '').replace(/[\t\n\r]/g, ' ');
    if (!from.trim()) throw new Error(`Entry ${i + 1} has no word.`);
    const re = /^\/(.+)\/([a-z]*)$/.exec(from);
    if (re) {
      try {
        new RegExp(re[1], re[2]);
      } catch (err) {
        throw new Error(`The pattern ${from} cannot be used: ${/** @type {Error} */ (err).message}`);
      }
    }
    lines.push(`${re ? from : from.trim()}\t${re ? to : to.trim()}`);
  }
  const comments = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter((l) => l.startsWith('#')) : ['# word<TAB>how it is said. Applied to every voice. Lines starting with # are notes.'];
  ensureDir(path.dirname(file));
  writeFileSync(file, [...comments, ...lines].join('\n') + '\n');
  return readEntries(file);
}

export function applyLexicon(text, /** @type {Lexicon} */ lexicon) {
  let out = text;
  for (const { pattern, to } of lexicon) out = out.replace(pattern, to);
  return out.replace(/\s+/g, ' ').trim();
}

// @ts-check
/**
 * The library: every Markdown file under the configured folders, newest first.
 *
 * Folders the user has ruled out are never entered, hidden folders and build folders are
 * skipped, and symbolic links are not followed.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { CACHE_DIR, HOME, isForbidden, loadConfig } from '../config.js';
import { docKey } from '../pipeline.js';

/**
 * @typedef {Object} LibraryFile
 * @property {string} path
 * @property {string} name   File name without the extension.
 * @property {string} folder Folder, shown relative to the home folder.
 * @property {number} size
 * @property {number} mtime  Milliseconds.
 */

/** @type {LibraryFile[]} */
let files = [];
let scanning = false;
let scannedAt = 0;

async function walk(dir, config, skip, seen, out) {
  if (seen.has(dir) || isForbidden(dir, config)) return;
  seen.add(dir);
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!skip.has(entry.name)) await walk(full, config, skip, seen, out);
    } else if (entry.isFile() && /\.(md|markdown)$/i.test(entry.name)) {
      try {
        const s = await stat(full);
        out.push({
          path: full,
          name: entry.name.replace(/\.(md|markdown)$/i, ''),
          folder: path.dirname(full).replace(HOME, '~'),
          size: s.size,
          mtime: s.mtimeMs,
        });
      } catch {
        // The file went away while listing.
      }
    }
  }
}

/** Lists the library again. Safe to call while a listing is running. */
export async function scanLibrary() {
  if (scanning) return;
  scanning = true;
  try {
    const config = loadConfig();
    const skip = new Set(config.skipDirs);
    /** @type {LibraryFile[]} */
    const out = [];
    const seen = new Set();
    for (const root of config.libraryRoots) await walk(path.resolve(root), config, skip, seen, out);
    out.sort((a, b) => b.mtime - a.mtime);
    files = out;
    scannedAt = Date.now();
  } finally {
    scanning = false;
  }
}

/** @type {{ at: number, keys: Map<string, 'video' | 'audio'> }} */
let made = { at: 0, keys: new Map() };

/** Keys of the documents that have had a video or an audio file made, and which, from the work folders. */
function madeKeys() {
  if (Date.now() - made.at < 4000) return made.keys;
  const dir = path.join(CACHE_DIR, 'docs');
  /** @type {Map<string, 'video' | 'audio'>} */
  const keys = new Map();
  if (existsSync(dir)) {
    for (const key of readdirSync(dir)) {
      if (existsSync(path.join(dir, key, 'render.json')) || existsSync(path.join(dir, key, 'render-draft.json'))) keys.set(key, 'video');
      else if (existsSync(path.join(dir, key, 'render-audio.json'))) keys.set(key, 'audio');
    }
  }
  made = { at: Date.now(), keys };
  return keys;
}

const withMade = (/** @type {LibraryFile[]} */ list) => {
  const keys = madeKeys();
  return list.map((f) => ({ ...f, made: keys.get(docKey(f.path)) ?? null }));
};

/**
 * Files whose path contains every word of the query, newest first.
 * @param {string} query
 * @param {number} limit
 * @param {string} [root] Only files under this folder.
 * @param {{ from?: number, sort?: string }} [opts] `sort` is `name`, `folder` or nothing for newest first.
 */
export function searchLibrary(query, limit = 200, root = '', opts = {}) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const under = root ? path.resolve(root) + path.sep : '';
  let hits = under ? files.filter((f) => f.path.startsWith(under)) : files;
  const total = hits.length;
  if (terms.length) hits = hits.filter((f) => terms.every((t) => f.path.toLowerCase().includes(t)));
  if (opts.sort === 'name' || opts.sort === 'folder') {
    const by = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
    const key = opts.sort;
    hits = [...hits].sort((a, b) => by.compare(a[key], b[key]) || by.compare(a.name, b.name));
  }
  const from = Math.max(0, opts.from ?? 0);
  return { total, from, matched: hits.length, scanning, scannedAt, roots: loadConfig().libraryRoots, files: withMade(hits.slice(from, from + limit)) };
}

/** One file as the list shows it, or nothing when it has gone. */
export function fileAt(p) {
  try {
    const s = statSync(p);
    return withMade([{ path: p, name: path.basename(p).replace(/\.(md|markdown)$/i, ''), folder: path.dirname(p).replace(HOME, '~'), size: s.size, mtime: s.mtimeMs }])[0];
  } catch {
    return null;
  }
}

/**
 * One folder as it is on disk: its folders, and its Markdown files. This is how a file outside
 * the library's folders is reached, and how a folder is added to the library.
 * @param {string} dir
 */
export function browse(dir) {
  const config = loadConfig();
  const full = path.resolve(dir || HOME);
  if (isForbidden(full, config)) throw new Error('That folder is one Rhapsode has been told not to read.');
  let entries;
  try {
    entries = readdirSync(full, { withFileTypes: true });
  } catch (err) {
    throw new Error(`That folder cannot be read: ${/** @type {NodeJS.ErrnoException} */ (err).code ?? /** @type {Error} */ (err).message}`);
  }
  /** @type {{ name: string, path: string }[]} */
  const folders = [];
  /** @type {LibraryFile[]} */
  const here = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const p = path.join(full, entry.name);
    if (entry.isDirectory()) {
      if (!isForbidden(p, config)) folders.push({ name: entry.name, path: p });
    } else if (entry.isFile() && /\.(md|markdown)$/i.test(entry.name)) {
      try {
        const s = statSync(p);
        here.push({ path: p, name: entry.name.replace(/\.(md|markdown)$/i, ''), folder: full.replace(HOME, '~'), size: s.size, mtime: s.mtimeMs });
      } catch {
        // The file went away while listing.
      }
    }
  }
  const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  folders.sort((a, b) => byName.compare(a.name, b.name));
  here.sort((a, b) => byName.compare(a.name, b.name));
  const drives = `/run/media/${path.basename(HOME)}`;
  return {
    dir: full,
    parent: full === path.parse(full).root ? null : path.dirname(full),
    inLibrary: config.libraryRoots.some((r) => full === r || full.startsWith(r + path.sep)),
    places: [{ name: 'Home', path: HOME }, ...(existsSync(drives) ? [{ name: 'Other drives', path: drives }] : [])],
    folders,
    files: withMade(here),
  };
}

/**
 * What has been made: every folder of the videos folder that holds a video or a narration,
 * newest first, joined with what the work folders remember about how it was made.
 */
export function finished() {
  const { outputDir } = loadConfig();
  /** @type {Map<string, any>} */
  const known = new Map();
  /** Each document's source file, by its key. @type {Map<string, string>} */
  const sources = new Map();
  const docs = path.join(CACHE_DIR, 'docs');
  const docSource = (key) => JSON.parse(readFileSync(path.join(docs, key, 'doc.json'), 'utf8')).source?.path;
  if (existsSync(docs)) {
    for (const key of readdirSync(docs)) {
      for (const name of ['render-audio.json', 'render.json', 'render-draft.json']) {
        try {
          const r = JSON.parse(readFileSync(path.join(docs, key, name), 'utf8'));
          // Records written before the source was kept: the document's own record has it.
          if (r.folder && !r.source) r.source = docSource(key);
          if (r.folder) known.set(r.folder, { ...(known.get(r.folder) ?? {}), ...r });
          if (r.source) sources.set(key, r.source);
        } catch {
          // No record of that kind for this document.
        }
      }
    }
  }
  /**
   * The file a folder was made from. A document keeps a record of its latest video and its latest
   * narration only, so an earlier one is found by the mark its folder carries, or, when it was made
   * before folders were marked, by a record of the same document whose folder has the same name.
   */
  const sourceOf = (folder) => {
    const record = known.get(folder);
    if (record?.source) return record.source;
    try {
      const key = readFileSync(path.join(folder, '.rhapsode-source'), 'utf8').trim().replace(/-draft$/, '');
      if (/^[a-z0-9-]+$/.test(key)) return sources.get(key) ?? docSource(key);
    } catch {
      // Not marked, or the document is no longer in the work folder.
    }
    const same = new Set([...known.values()].filter((r) => r.source && path.basename(r.folder) === path.basename(folder)).map((r) => r.source));
    return same.size === 1 ? [...same][0] : null;
  };
  const list = [];
  if (existsSync(outputDir)) {
    for (const entry of readdirSync(outputDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const folder = path.join(outputDir, entry.name);
      const file = (suffix) => {
        const p = path.join(folder, entry.name + suffix);
        return existsSync(p) ? p : null;
      };
      const video = file('.mp4');
      const audio = file('.m4a');
      if (!video && !audio) continue;
      const s = statSync(/** @type {string} */ (video ?? audio));
      const record = known.get(folder);
      const source = sourceOf(folder);
      list.push({
        title: record?.title ?? entry.name,
        folder,
        video,
        audio,
        bytes: s.size,
        mtime: s.mtimeMs,
        duration: record?.duration ?? null,
        height: video ? (record?.height ?? null) : null,
        source: source && existsSync(source) ? source : null,
      });
    }
  }
  list.sort((a, b) => b.mtime - a.mtime);
  return { folder: outputDir, list };
}

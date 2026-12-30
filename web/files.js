// @ts-check
/** Finding a document and its pictures: files the reader dropped, or a public address. */
import { isDarkInk } from '../src/direct/html.js';

/** Build badges and tracking pixels, which mean nothing in a film. */
const BADGE = /shields\.io|badge|badgen\.net|travis-ci|codecov|circleci|coveralls|actions\/workflows|\/workflows\/|isitmaintained|opencollective|producthunt|star-history|contrib\.rocks|hits\.|visitor/i;
const MARKDOWN = /\.(md|markdown|mdx|qmd|rmd|txt)$/i;

/** @typedef {{ name: string, text: string, files: Map<string, Blob>, base: string }} Source */

/**
 * Turns what somebody typed into the address of Markdown a page may read: a GitHub or GitLab
 * page becomes its raw file, a repository its README.
 * @param {string} said
 * @returns {string[]} Addresses to try in order.
 */
export function addresses(said) {
  let text = said.trim();
  if (/^[\w.-]+\/[\w.-]+$/.test(text)) text = `https://github.com/${text}`;
  if (!/^https?:/i.test(text)) text = `https://${text}`;
  const url = new URL(text);
  const parts = url.pathname.split('/').filter(Boolean);
  if (/(^|\.)github\.com$/.test(url.hostname) && parts.length >= 2) {
    const [owner, repo, kind, ref, ...rest] = parts;
    const raw = `https://raw.githubusercontent.com/${owner}/${repo.replace(/\.git$/, '')}`;
    if ((kind === 'blob' || kind === 'raw') && MARKDOWN.test(rest.at(-1) ?? '')) return [`${raw}/${ref}/${rest.join('/')}`];
    const dir = kind === 'tree' ? `${ref}/${rest.map((p) => p + '/').join('')}` : 'HEAD/';
    return ['README.md', 'readme.md', 'Readme.md', 'README.markdown', '.github/README.md', 'docs/README.md'].map((f) => `${raw}/${dir}${f}`);
  }
  if (url.hostname === 'gist.github.com' && parts.length >= 2) return [`https://gist.githubusercontent.com/${parts[0]}/${parts[1]}/raw`];
  if (/gitlab/.test(url.hostname) && url.pathname.includes('/-/blob/')) return [url.href.replace('/-/blob/', '/-/raw/')];
  return [url.href];
}

/** @param {string} said @returns {Promise<Source>} */
export async function fetchSource(said) {
  let list;
  try {
    list = addresses(said);
  } catch {
    throw new Error('That is not an address.');
  }
  let status = 0;
  for (const address of list) {
    let res;
    try {
      res = await fetch(address, { credentials: 'omit' });
    } catch {
      throw new Error(`${new URL(address).hostname} does not let other pages read its files. Save the file and drop it here.`);
    }
    if (!res.ok) {
      status = res.status;
      continue;
    }
    const text = await res.text();
    if (/^\s*<(!doctype|html)/i.test(text)) throw new Error('That address is a web page. It needs to be the Markdown file itself.');
    const path = new URL(address).pathname.split('/').filter(Boolean);
    return { name: decodeURIComponent(/^readme/i.test(path.at(-1) ?? '') && path.length > 2 ? path[1] : (path.at(-1) ?? 'Untitled')), text, files: new Map(), base: address };
  }
  throw new Error(status === 404 ? 'There is no Markdown file at that address.' : `The file could not be read (${status}).`);
}

/** Every file in what was dropped, folders included. @param {DataTransfer} data @returns {Promise<Map<string, File>>} */
export async function dropped(data) {
  /** @type {Map<string, File>} */
  const out = new Map();
  const entries = [...data.items].map((item) => item.webkitGetAsEntry?.()).filter((e) => e !== null && e !== undefined);
  if (!entries.length) {
    for (const f of data.files) out.set(f.name, f);
    return out;
  }
  const walk = async (/** @type {any} */ entry, /** @type {string} */ at) => {
    if (out.size > 4000 || /^(\.|node_modules$)/.test(entry.name)) return;
    if (entry.isFile) out.set(at + entry.name, await new Promise((yes, no) => entry.file(yes, no)));
    else {
      const reader = entry.createReader();
      for (;;) {
        const some = /** @type {any[]} */ (await new Promise((yes, no) => reader.readEntries(yes, no)));
        if (!some.length) break;
        for (const e of some) await walk(e, `${at}${entry.name}/`);
      }
    }
  };
  for (const e of entries) await walk(e, '');
  return out;
}

/** The Markdown files among them, READMEs and shallow ones first. @param {Map<string, Blob>} files */
export function documents(files) {
  const depth = (/** @type {string} */ p) => p.split('/').length;
  return [...files.keys()].filter((p) => MARKDOWN.test(p)).sort((a, b) => depth(a) - depth(b) || Number(/readme/i.test(b)) - Number(/readme/i.test(a)) || a.localeCompare(b, undefined, { numeric: true }));
}

const TYPES = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' };

/** One picture, brought into the page so it can be measured and filmed. */
async function picture(/** @type {string} */ src, /** @type {Source} */ source, /** @type {string} */ docPath) {
  const clean = src.split('#')[0].split('?')[0];
  const name = clean.split('/').pop() ?? '';
  /** @type {Blob | undefined} */
  let blob;
  if (/^data:/i.test(src)) blob = await (await fetch(src)).blob();
  else if (!/^https?:/i.test(src)) {
    // Beside the note, then anywhere in what was dropped, as Obsidian does.
    const dir = docPath.split('/').slice(0, -1);
    const want = [];
    for (const part of [...dir, ...decodeURIComponent(clean).split('/')]) part === '..' ? want.pop() : part && part !== '.' && want.push(part);
    const exact = source.files.get(want.join('/'));
    const byName = exact ? null : [...source.files.keys()].find((p) => p.split('/').pop()?.toLowerCase() === decodeURIComponent(name).toLowerCase());
    blob = exact ?? (byName ? source.files.get(byName) : undefined);
  }
  if (!blob && (source.base || /^https?:/i.test(src))) {
    let address = new URL(src, source.base || undefined).href;
    // A picture's page on GitHub, where the picture itself is meant.
    address = address.replace(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:blob|raw)\//, 'https://raw.githubusercontent.com/$1/$2/');
    const res = await fetch(address, { credentials: 'omit', signal: AbortSignal.timeout(12_000) });
    if (!res.ok) return null;
    blob = await res.blob();
  }
  if (!blob) return null;
  const ext = /\.([a-z]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  const svg = ext === 'svg' || /svg/.test(blob.type);
  if (svg) {
    const text = await blob.text();
    const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
    if (root.localName !== 'svg') return null;
    const box = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
    const [w, h] = box.length === 4 && box[2] > 0 ? [box[2], box[3]] : [parseFloat(root.getAttribute('width') ?? ''), parseFloat(root.getAttribute('height') ?? '')];
    if (h && h < 28) return null; // a badge by another name
    // Without a size of its own a browser gives an SVG image 300 by 150.
    if (w && h) {
      root.setAttribute('width', String(w));
      root.setAttribute('height', String(h));
    }
    return { url: URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(root)], { type: TYPES.svg })) + '#figure.svg', aspect: w && h ? w / h : undefined, dark: isDarkInk(text), svg: true };
  }
  const typed = blob.type.startsWith('image/') ? blob : new Blob([blob], { type: TYPES[ext] ?? 'image/png' });
  const bitmap = await createImageBitmap(typed).catch(() => null);
  if (!bitmap) return null;
  const { width, height } = bitmap;
  bitmap.close();
  if (width < 200 && height < 200) return null; // an icon
  return { url: URL.createObjectURL(typed) + `#${ext || 'png'}`, aspect: width / height, dark: false, svg: false };
}

/**
 * The figure finder for `ingestText`. A picture that cannot be had is left out of the film and
 * named in the warnings.
 * @param {Source} source
 * @param {string} docPath
 */
export function figuresFrom(source, docPath) {
  return async (/** @type {import('../src/types').Block[]} */ blocks, /** @type {string} */ _dir, /** @type {string[]} */ warnings) => {
    /** @type {Map<string, Promise<Awaited<ReturnType<typeof picture>>>>} */
    const seen = new Map();
    const visit = async (/** @type {import('../src/types').Block[]} */ list) => {
      const looked = await Promise.all(
        list.map(async (b) => {
          if (b.kind === 'quote') return visit(b.children).then(() => true);
          if (b.kind !== 'figure') return true;
          if (BADGE.test(b.src)) return false;
          if (!seen.has(b.src)) seen.set(b.src, picture(b.src, source, docPath).catch(() => null));
          const got = await seen.get(b.src);
          if (!got) {
            warnings.push(`Picture not found: ${b.src}`);
            return false;
          }
          // The stage decides a drawing from a photograph by the end of its address.
          Object.assign(b, { src: got.url, found: true, aspect: got.aspect ? Math.round(got.aspect * 1000) / 1000 : undefined, darkInk: got.dark });
          return true;
        }),
      );
      for (let i = list.length - 1; i >= 0; i--) if (!looked[i]) list.splice(i, 1);
    };
    await visit(blocks);
  };
}

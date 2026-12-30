// @ts-check
/**
 * Stage 1, ingest: a Markdown file becomes a `Doc`.
 *
 * The Doc keeps what the file says and nothing about how it will sound or look. Blocks are flat and
 * in source order. A block nested inside a list item (display maths, code) is lifted out between
 * two list blocks so later stages never deal with nesting, apart from quotes.
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import MarkdownIt from 'markdown-it';
import { aspectOf } from './image-size.js';
import { isForbidden } from '../config.js';
import { obsidianRules } from './rules.js';

/** @typedef {import('../types').Doc} Doc */
/** @typedef {import('../types').Block} Block */
/** @typedef {import('../types').Inline} Inline */
/** @typedef {import('../types').ListItem} ListItem */

const IMAGE_EXT = new Set(['.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif']);

const md = new MarkdownIt({ html: true, linkify: false, typographer: false }).use(obsidianRules);

/**
 * @param {string} file Absolute path of a Markdown file.
 * @returns {Promise<Doc>}
 */
export async function ingest(file) {
  if (isForbidden(file)) throw new Error('That file is in a folder Rhapsode has been told not to read.');
  const raw = await readFile(file, 'utf8');
  return ingestText(raw, file);
}

/**
 * @param {string} raw
 * @param {string} file Path the text came from; relative embeds resolve against its folder.
 * @param {(blocks: Block[], dir: string, warnings: string[]) => Promise<void>} [figures]
 *   Finds the files of figures, in place of a search of the disk. A page in a browser has its own.
 * @returns {Promise<Doc>}
 */
export async function ingestText(raw, file, figures = resolveFigures) {
  const text = raw.replace(/\r\n?/g, '\n');
  const { meta, body, offset } = frontMatter(text);
  const tokens = md.parse(body, {});
  /** @type {string[]} */
  const warnings = [];
  const builder = new Builder(offset, warnings);
  const blocks = builder.blocks(tokens, 0, tokens.length);

  const dir = path.dirname(file);
  await figures(blocks, dir, warnings);

  const firstH1 = blocks.find((b) => b.kind === 'heading' && b.level === 1);
  const title =
    (firstH1 && firstH1.kind === 'heading' && plain(firstH1.inlines).trim()) ||
    meta.title ||
    path.basename(file).replace(/\.(md|markdown)$/i, '');

  return {
    version: 1,
    source: { path: file, dir, sha256: createHash('sha256').update(raw).digest('hex'), title },
    meta,
    blocks,
    warnings,
  };
}

/** Text of an inline tree with all formatting removed. Maths is kept as its TeX. */
export function plain(/** @type {Inline[]} */ inlines) {
  let out = '';
  for (const n of inlines) {
    if (n.t === 'text' || n.t === 'code') out += n.v;
    else if (n.t === 'math') out += n.tex;
    else if (n.t === 'break') out += ' ';
    else out += plain(n.c);
  }
  return out;
}

function frontMatter(text) {
  /** @type {Record<string, string>} */
  const meta = {};
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  if (!m) return { meta, body: text, offset: 0 };
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (kv) meta[kv[1]] = kv[2].replace(/^["']|["']$/g, '');
  }
  return { meta, body: text.slice(m[0].length), offset: m[0].split('\n').length - 1 };
}

class Builder {
  /**
   * @param {number} lineOffset Lines removed with the front matter.
   * @param {string[]} warnings
   */
  constructor(lineOffset, warnings) {
    this.lineOffset = lineOffset;
    this.warnings = warnings;
    /** @type {Map<string, number>} */
    this.seen = new Map();
  }

  id(kind, text) {
    const hash = createHash('sha1').update(kind + '\n' + text).digest('hex').slice(0, 8);
    const n = this.seen.get(hash) ?? 0;
    this.seen.set(hash, n + 1);
    return `${kind[0]}${hash}${n ? '-' + n : ''}`;
  }

  /** @returns {[number, number]} */
  lines(token) {
    const [a, b] = token.map ?? [0, 0];
    return [a + this.lineOffset, b + this.lineOffset];
  }

  /**
   * Converts tokens[from, to) into blocks.
   * @returns {Block[]}
   */
  blocks(tokens, from, to) {
    /** @type {Block[]} */
    const out = [];
    let i = from;
    while (i < to) {
      const t = tokens[i];
      const close = t.nesting === 1 ? matching(tokens, i) : i;
      switch (t.type) {
        case 'heading_open': {
          const inlines = this.inlines(tokens[i + 1].children ?? []);
          const level = /** @type {1|2|3|4|5|6} */ (Number(t.tag.slice(1)));
          if (plain(inlines).trim()) {
            out.push({ id: this.id('heading', plain(inlines)), kind: 'heading', level, inlines, lines: this.lines(t) });
          }
          break;
        }
        case 'paragraph_open':
          out.push(...this.paragraph(tokens[i + 1], t));
          break;
        case 'bullet_list_open':
        case 'ordered_list_open':
          out.push(...this.list(tokens, i, close));
          break;
        case 'blockquote_open':
          out.push(this.quote(tokens, i, close));
          break;
        case 'fence':
        case 'code_block': {
          const lang = (t.info ?? '').trim().split(/\s+/)[0].toLowerCase();
          const text = t.content.replace(/\n$/, '');
          out.push({ id: this.id('code', lang + text), kind: 'code', lang, text, lines: this.lines(t) });
          break;
        }
        case 'math_block':
          out.push({ id: this.id('math', t.content), kind: 'math', tex: t.content, lines: this.lines(t) });
          break;
        case 'hr':
          out.push({ id: this.id('rule', String(t.map?.[0])), kind: 'rule', lines: this.lines(t) });
          break;
        case 'table_open':
          out.push(this.table(tokens, i, close));
          break;
        case 'html_block':
          out.push(...this.htmlBlock(t));
          break;
        default:
          break;
      }
      i = close + 1;
    }
    return out;
  }

  /** A paragraph, or the figures it consists of. */
  paragraph(inlineToken, open) {
    const children = inlineToken.children ?? [];
    const meaningful = children.filter((c) => !(c.type === 'softbreak' || (c.type === 'text' && !c.content.trim())));
    const isFigure = (c) => c.type === 'image' || (c.type === 'embed' && isImage(c.meta.target));
    if (meaningful.length && meaningful.every(isFigure)) {
      return meaningful.map((c) => this.figure(c, open));
    }
    // A picture on a line of its own inside a paragraph, most often one with its caption on the next
    // line, stands by itself; the lines around it are read as paragraphs.
    /** @type {(typeof children)[]} */
    const lines = [[]];
    for (const c of children) {
      if (c.type === 'softbreak' || c.type === 'hardbreak') lines.push([]);
      else lines[lines.length - 1].push(c);
    }
    const alone = (line) => line.some(isFigure) && line.every((c) => isFigure(c) || (c.type === 'text' && !c.content.trim()));
    if (lines.length > 1 && lines.some(alone)) {
      /** @type {Block[]} */
      const out = [];
      let rest = [];
      const flush = () => {
        if (rest.length) out.push(...this.paragraph({ ...inlineToken, content: '', children: rest }, open));
        rest = [];
      };
      for (const line of lines) {
        if (alone(line)) {
          flush();
          out.push(...line.filter(isFigure).map((c) => this.figure(c, open)));
        } else rest.push(...(rest.length ? [children.find((c) => c.type === 'softbreak' || c.type === 'hardbreak')] : []), ...line);
      }
      flush();
      return out;
    }
    // A footnote definition is reference matter, not something to read out.
    if (/^\[\^[^\]]+\]:/.test(inlineToken.content)) return [];

    const inlines = this.inlines(children);
    if (!plain(inlines).trim()) return [];
    // A line of nothing but links to other notes ("Home · ← L02 · L04 →") is navigation between
    // files. It means nothing in a video, so it is left out.
    const isLink = (i) => i.t === 'wikilink' || i.t === 'link';
    const links = inlines.filter(isLink).length;
    const between = inlines.filter((i) => !isLink(i));
    const onlyLinks = between.every((i) => i.t === 'break' || (i.t === 'text' && !/[\p{L}\p{N}]/u.test(i.v)));
    if (onlyLinks && (links > 1 || (links === 1 && /[←→↑↓]/.test(plain(inlines))))) return [];
    /** @type {Block} */
    const block = { id: this.id('paragraph', plain(inlines)), kind: 'paragraph', inlines, lines: this.lines(open) };
    return [block];
  }

  /** @returns {Block} */
  figure(token, open) {
    let src, alt, width;
    if (token.type === 'image') {
      src = decodeURI(token.attrGet('src') ?? '');
      alt = token.content ?? '';
    } else {
      src = token.meta.target;
      alt = '';
      const w = /^(\d+)(?:x\d+)?$/.exec(token.meta.label);
      if (w) width = Number(w[1]);
      else alt = token.meta.label;
    }
    return { id: this.id('figure', src), kind: 'figure', src, found: false, alt, width, lines: this.lines(open) };
  }

  /**
   * A list, flattened. Anything in an item that is not a paragraph or a nested list is lifted out,
   * splitting the list around it.
   * @returns {Block[]}
   */
  list(tokens, openIndex, closeIndex) {
    /** @type {Block[]} */
    const out = [];
    const ordered = tokens[openIndex].type === 'ordered_list_open';
    /** @type {ListItem[]} */
    let items = [];
    const openToken = tokens[openIndex];
    const flush = () => {
      if (!items.length) return;
      const text = items.map((it) => it.marker + plain(it.inlines)).join('\n');
      out.push({ id: this.id('list', text), kind: 'list', ordered, items, lines: this.lines(openToken) });
      items = [];
    };

    const walk = (from, to, depth) => {
      let i = from;
      while (i < to) {
        const t = tokens[i];
        const close = t.nesting === 1 ? matching(tokens, i) : i;
        if (t.type === 'list_item_open') {
          const isOrdered = tokens[from - 1]?.type === 'ordered_list_open';
          let marker = isOrdered ? `${t.info}.` : '';
          let first = true;
          let j = i + 1;
          while (j < close) {
            const c = tokens[j];
            const cClose = c.nesting === 1 ? matching(tokens, j) : j;
            if (c.type === 'paragraph_open') {
              const blocks = this.paragraph(tokens[j + 1], c);
              for (const b of blocks) {
                if (b.kind === 'paragraph') {
                  const item = /** @type {ListItem} */ ({ depth, marker: first ? marker : '', inlines: b.inlines });
                  taskState(item);
                  items.push(item);
                  first = false;
                } else {
                  flush();
                  out.push(b);
                }
              }
            } else if (c.type === 'bullet_list_open' || c.type === 'ordered_list_open') {
              walk(j + 1, cClose, depth + 1);
            } else {
              flush();
              out.push(...this.blocks(tokens, j, cClose + 1));
            }
            j = cClose + 1;
          }
        }
        i = close + 1;
      }
    };
    walk(openIndex + 1, closeIndex, 0);
    flush();
    return out;
  }

  /** @returns {Block} */
  quote(tokens, openIndex, closeIndex) {
    // Obsidian callout: the quote's first line is "[!type] Optional title".
    let callout;
    /** @type {Inline[] | undefined} */
    let title;
    const first = tokens[openIndex + 2];
    if (tokens[openIndex + 1]?.type === 'paragraph_open' && first?.type === 'inline') {
      const m = /^\[!([A-Za-z-]+)\][+-]?[ \t]*/.exec(first.content);
      const kids = first.children ?? [];
      if (m && kids[0]?.type === 'text') {
        callout = m[1].toLowerCase();
        const lineEnd = kids.findIndex((c) => c.type === 'softbreak' || c.type === 'hardbreak');
        const titleKids = lineEnd === -1 ? kids : kids.slice(0, lineEnd);
        titleKids[0].content = titleKids[0].content.slice(m[0].length);
        const inlines = this.inlines(titleKids);
        if (plain(inlines).trim()) title = inlines;
        first.children = lineEnd === -1 ? [] : kids.slice(lineEnd + 1);
        first.content = first.content.includes('\n') ? first.content.slice(first.content.indexOf('\n') + 1) : '';
      }
    }
    const children = this.blocks(tokens, openIndex + 1, closeIndex);
    const text = children.map((c) => c.id).join(',') + (title ? plain(title) : '');
    return { id: this.id('quote', text), kind: 'quote', callout, title, children, lines: this.lines(tokens[openIndex]) };
  }

  /** @returns {Block} */
  table(tokens, openIndex, closeIndex) {
    /** @type {Inline[][]} */
    let head = [];
    /** @type {Inline[][][]} */
    const rows = [];
    /** @type {('left'|'center'|'right'|null)[]} */
    const align = [];
    let inHead = false;
    /** @type {Inline[][]} */
    let row = [];
    for (let i = openIndex + 1; i < closeIndex; i++) {
      const t = tokens[i];
      if (t.type === 'thead_open') inHead = true;
      else if (t.type === 'thead_close') inHead = false;
      else if (t.type === 'tr_open') row = [];
      else if (t.type === 'tr_close') {
        if (inHead) head = row;
        else rows.push(row);
      } else if (t.type === 'th_open' || t.type === 'td_open') {
        if (inHead) {
          const style = t.attrGet('style') ?? '';
          const m = /text-align:(left|center|right)/.exec(style);
          align.push(m ? /** @type {'left'|'center'|'right'} */ (m[1]) : null);
        }
        row.push(this.inlines(tokens[i + 1].children ?? []));
      }
    }
    const text = [head, ...rows].map((r) => r.map(plain).join('|')).join('\n');
    return { id: this.id('table', text), kind: 'table', head, rows, align, lines: this.lines(tokens[openIndex]) };
  }

  /** Raw HTML: an image becomes a figure, a comment disappears, anything else keeps its text. */
  htmlBlock(token) {
    const html = token.content.replace(/<!--[\s\S]*?-->/g, '');
    /** @type {Block[]} */
    const out = [];
    for (const m of html.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) {
      const alt = /\balt=["']([^"']*)["']/i.exec(m[0])?.[1] ?? '';
      out.push({ id: this.id('figure', m[1]), kind: 'figure', src: m[1], found: false, alt, lines: this.lines(token) });
    }
    const text = unescapeHtml(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (text) {
      out.push({ id: this.id('paragraph', text), kind: 'paragraph', inlines: [{ t: 'text', v: text }], lines: this.lines(token) });
    }
    return out;
  }

  /**
   * Inline tokens to an inline tree.
   * @returns {Inline[]}
   */
  inlines(children) {
    /** @type {Inline[]} */
    const root = [];
    /** @type {Inline[][]} */
    const stack = [root];
    const top = () => stack[stack.length - 1];
    const text = (v) => {
      const cleaned = v.replace(/\[\^[^\]\s]+\]/g, ''); // footnote references
      if (!cleaned) return;
      const list = top();
      const last = list[list.length - 1];
      if (last && last.t === 'text') last.v += cleaned;
      else list.push({ t: 'text', v: cleaned });
    };
    const open = (node) => {
      top().push(node);
      stack.push(node.c);
    };
    const close = () => {
      if (stack.length > 1) stack.pop();
    };

    for (const c of children) {
      switch (c.type) {
        case 'text':
          text(c.content);
          break;
        case 'softbreak':
          text(' ');
          break;
        case 'hardbreak':
          top().push({ t: 'break' });
          break;
        case 'code_inline':
          top().push({ t: 'code', v: c.content });
          break;
        case 'math_inline':
          top().push({ t: 'math', tex: c.content });
          break;
        case 'em_open':
          open({ t: 'em', c: [] });
          break;
        case 'strong_open':
          open({ t: 'strong', c: [] });
          break;
        case 's_open':
          open({ t: 'del', c: [] });
          break;
        case 'mark_open':
          open({ t: 'mark', c: [] });
          break;
        case 'link_open':
          open({ t: 'link', href: c.attrGet('href') ?? '', c: [] });
          break;
        case 'em_close':
        case 'strong_close':
        case 's_close':
        case 'mark_close':
        case 'link_close':
          close();
          break;
        case 'wikilink':
          top().push({ t: 'wikilink', target: c.meta.target, c: [{ t: 'text', v: c.meta.shown }] });
          break;
        case 'embed':
          if (!isImage(c.meta.target)) this.warnings.push(`Embedded note skipped: ![[${c.meta.target}]]`);
          else this.warnings.push(`Image inside a line of text skipped: ${c.meta.target}`);
          break;
        case 'image':
          this.warnings.push(`Image inside a line of text skipped: ${c.attrGet('src')}`);
          break;
        case 'html_inline':
          if (/^<br\s*\/?>$/i.test(c.content)) top().push({ t: 'break' });
          break;
        default:
          if (c.content) text(c.content);
      }
    }
    // An Obsidian block id (" ^m1") names the paragraph for links and is not part of what it says.
    const last = root[root.length - 1];
    if (last?.t === 'text') last.v = last.v.replace(/(?:^|\s+)\^[A-Za-z0-9-]+\s*$/, '');
    if (last?.t === 'text' && !last.v) root.pop();
    return root;
  }
}

/** Index of the token that closes the one opened at `i`. */
function matching(tokens, i) {
  let depth = 0;
  for (let j = i; j < tokens.length; j++) {
    depth += tokens[j].nesting;
    if (depth === 0) return j;
  }
  return tokens.length - 1;
}

function isImage(target) {
  return IMAGE_EXT.has(path.extname(target.split('#')[0]).toLowerCase());
}

function taskState(/** @type {ListItem} */ item) {
  const first = item.inlines[0];
  if (!first || first.t !== 'text') return;
  const m = /^\[([ xX])\]\s+/.exec(first.v);
  if (!m) return;
  item.checked = m[1] !== ' ';
  first.v = first.v.slice(m[0].length);
}

function unescapeHtml(s) {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Finds each figure's file. Obsidian resolves an embed by name anywhere in the vault; without a
 * vault, look beside the note, then in the three folders above it, then by file name anywhere
 * below the note's folder.
 */
async function resolveFigures(blocks, dir, warnings) {
  /** @type {Map<string, string|null>} */
  const cache = new Map();
  /** @type {Map<string, string>|null} */
  let byName = null;

  const find = async (src) => {
    if (/^(https?:|data:)/i.test(src)) return null;
    const clean = src.split('#')[0];
    const candidates = [path.resolve(dir, clean)];
    let up = dir;
    for (let i = 0; i < 3; i++) {
      up = path.dirname(up);
      candidates.push(path.resolve(up, clean));
    }
    for (const c of candidates) {
      if (!isForbidden(c) && await isFile(c)) return c;
    }
    if (!byName) {
      byName = new Map();
      await indexImages(dir, byName, 0);
    }
    return byName.get(path.basename(clean).toLowerCase()) ?? null;
  };

  const visit = async (list) => {
    for (const b of list) {
      if (b.kind === 'quote') await visit(b.children);
      if (b.kind !== 'figure') continue;
      if (!cache.has(b.src)) cache.set(b.src, await find(b.src));
      const hit = cache.get(b.src);
      if (hit) {
        b.src = hit;
        b.found = true;
        b.aspect = aspectOf(hit);
      } else {
        warnings.push(`Figure not found: ${b.src}`);
      }
    }
  };
  await visit(blocks);
}

async function isFile(p) {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

/** Indexes image files by lower-case name, to a bounded depth and count. */
async function indexImages(dir, byName, depth) {
  if (depth > 4 || byName.size > 20000 || isForbidden(dir)) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await indexImages(full, byName, depth + 1);
    else if (e.isFile() && IMAGE_EXT.has(path.extname(e.name).toLowerCase()) && !byName.has(e.name.toLowerCase())) {
      byName.set(e.name.toLowerCase(), full);
    }
  }
}

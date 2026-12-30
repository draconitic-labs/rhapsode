// @ts-check
/**
 * Blocks to stage HTML. Every part that is spoken or held on its own is wrapped in an element
 * with `class="u"` and `data-u="<utterance id>"`; the player shows, lights and dims those
 * elements by id and needs to know nothing else about the document.
 */
import { readFileSync } from 'node:fs';
import hljs from 'highlight.js';
import katex from 'katex';
import { blockParts } from '../speech/parts.js';
import { flatten } from '../speech/runs.js';

/** @typedef {import('../types').Block} Block */
/** @typedef {import('../speech/runs.js').Run} Run */
/** @typedef {import('../speech/parts.js').BlockPart} BlockPart */

/** A figure at least this wide for its height stays in the column, where it is given more width. */
export const WIDE = 2.9;

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ESC[c]);

function math(tex, display) {
  try {
    return katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: false, output: 'html' });
  } catch {
    return `<code class="tex-error">${esc(tex)}</code>`;
  }
}

/** @param {string} html @param {Run} run */
function marked(html, run) {
  for (const m of [...run.marks].reverse()) html = m === 'link' ? `<span class="link">${html}</span>` : `<${m}>${html}</${m}>`;
  return html;
}

/** @param {Run[]} runs */
export function runsHtml(runs) {
  let out = '';
  // Punctuation against a formula stays on its line: a browser would break between the two.
  let taken = 0;
  for (const [i, r] of runs.entries()) {
    const piece =
      r.t === 'text' ? esc(r.v.slice(taken))
      : r.t === 'code' ? `<code>${esc(r.v)}</code>`
      : r.t === 'math' ? math(r.v, false)
      : '<br>';
    taken = 0;
    const next = runs[i + 1];
    const close = r.t === 'math' && next?.t === 'text' ? /^[.,;:!?)\]’”'"]+/.exec(next.v)?.[0] : undefined;
    out += close ? `<span class="tie">${marked(piece, r)}${marked(esc(close), next)}</span>` : marked(piece, r);
    if (close) taken = close.length;
  }
  return out;
}

const span = (/** @type {BlockPart} */ part) => `<span class="u" data-u="${part.u}">${runsHtml(part.runs ?? [])}</span>`;

/**
 * Whether an SVG is drawn in dark ink for a light page. A theme with a dark ground inverts such
 * figures; figures already drawn in light ink are left alone.
 */
function darkInk(file) {
  try {
    return isDarkInk(readFileSync(file, 'utf8'));
  } catch {
    return false;
  }
}

/** @param {string} text An SVG's source. */
export function isDarkInk(text) {
  const svg = text.slice(0, 2_000_000);
  let dark = 0;
  let light = 0;
  const colour = /(?:fill|stroke)\s*[=:]\s*["']?\s*(#[0-9a-fA-F]{3,8}|rgb\([^)]*\)|black|white|currentColor)/g;
  for (const m of svg.matchAll(colour)) {
    const lum = luminance(m[1]);
    if (lum === null) continue;
    if (lum < 0.35) dark++;
    else if (lum > 0.65) light++;
  }
  // Paths with no colour at all are drawn black by default.
  if (dark === 0 && light === 0) return true;
  return dark >= light;
}

function luminance(c) {
  if (c === 'black') return 0;
  if (c === 'white') return 1;
  if (c === 'currentColor') return null;
  let r, g, b;
  if (c.startsWith('#')) {
    const h = c.slice(1);
    const full = h.length <= 4 ? [...h.slice(0, 3)].map((x) => x + x).join('') : h.slice(0, 6);
    [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  } else {
    const parts = c.slice(4, -1).split(',').map((p) => p.trim());
    if (parts.length < 3) return null;
    [r, g, b] = parts.map((p) => (p.endsWith('%') ? parseFloat(p) / 100 : parseFloat(p) / 255));
  }
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * @param {Block} block
 * @param {(absolutePath: string) => string} assetUrl Turns a figure's file path into a URL the player can load.
 * @param {{ equations?: string, tables?: string }} [reading] The same choices the script was built with.
 * @returns {{ kind: string, html: string }}
 */
export function blockHtml(block, assetUrl, reading) {
  const parts = blockParts(block, reading);
  const u = parts[0]?.u ?? `${block.id}:0`;
  switch (block.kind) {
    case 'heading':
      return { kind: 'heading', html: `<h3 class="b b-heading l${block.level}">${parts.map(span).join(' ')}</h3>` };
    case 'paragraph':
      // A paragraph that opens in bold ("Theorem.", "Step 1.") has a run-in head.
      return { kind: 'paragraph', html: `<p class="b b-paragraph${block.inlines[0]?.t === 'strong' ? ' lead-in' : ''}">${parts.map(span).join(' ')}</p>` };
    case 'list': {
      let html = `<div class="b b-list${block.ordered ? ' ordered' : ''}">`;
      block.items.forEach((item, li) => {
        const mine = parts.filter((p) => p.li === li);
        if (!mine.length) return;
        const marker = block.ordered ? esc(item.marker) : item.checked === undefined ? '' : item.checked ? '✓' : '';
        html +=
          `<div class="li d${Math.min(item.depth, 3)}${item.checked ? ' checked' : ''}">` +
          `<span class="marker u" data-u="${mine[0].u}">${marker}</span>` +
          `<div class="li-body">${mine.map(span).join(' ')}</div></div>`;
      });
      return { kind: 'list', html: html + '</div>' };
    }
    case 'math':
      return { kind: 'math', html: `<div class="b b-math u" data-u="${u}">${math(block.tex, true)}</div>` };
    case 'code': {
      if (block.lang === 'mermaid') {
        return { kind: 'diagram', html: `<pre class="b b-code b-diagram u" data-u="${u}"><code>${esc(block.text)}</code></pre>` };
      }
      const code = hljs.getLanguage(block.lang) ? hljs.highlight(block.text, { language: block.lang }).value : esc(block.text);
      const label = block.lang ? `<span class="lang">${esc(block.lang)}</span>` : '';
      return { kind: 'code', html: `<pre class="b b-code u" data-u="${u}">${label}<code>${code}</code></pre>` };
    }
    case 'figure': {
      if (!block.found) {
        return { kind: 'figure', html: `<div class="b b-figure missing u" data-u="${u}">${esc(block.alt || block.src)}</div>` };
      }
      const svg = /\.svg$/i.test(block.src);
      // A drawing says which ink it is in, so a theme can turn it over or give it a plate. A photograph says nothing.
      const cls = (svg ? (block.darkInk ?? darkInk(block.src) ? ' ink-dark' : ' ink-light') : '') + ((block.aspect ?? 0) >= WIDE ? ' wide' : '');
      // A width given in the note sizes the picture for a page; on the stage it fills the column.
      return {
        kind: 'figure',
        html: `<figure class="b b-figure${cls} u" data-u="${u}"><img src="${esc(assetUrl(block.src))}" alt="${esc(block.alt)}"></figure>`,
      };
    }
    case 'table': {
      const cell = (tag, inlines, i) => {
        const align = block.align[i] ? ` style="text-align:${block.align[i]}"` : '';
        return `<${tag}${align}>${runsHtml(flatten(inlines))}</${tag}>`;
      };
      const head = block.head.length ? `<thead class="u" data-u="${u}"><tr>${block.head.map((c, i) => cell('th', c, i)).join('')}</tr></thead>` : '';
      // A table shown without being read is one part: every row carries that part's id.
      const whole = parts.length === 1 && parts[0].kind === 'hold';
      const rows = block.rows
        .map((row, r) => `<tr class="u" data-u="${whole ? u : `${block.id}:${r}`}">${row.map((c, i) => cell('td', c, i)).join('')}</tr>`)
        .join('');
      return { kind: 'table', html: `<table class="b b-table">${head}<tbody>${rows}</tbody></table>` };
    }
    case 'quote': {
      const title = parts.find((p) => p.title);
      const cls = block.callout ? ` callout c-${esc(block.callout)}` : '';
      const inner = block.children.map((child) => blockHtml(child, assetUrl, reading).html).join('');
      const head = title ? `<div class="q-title">${span(title)}</div>` : '';
      return { kind: 'quote', html: `<blockquote class="b b-quote${cls}" data-follow="${u}">${head}${inner}</blockquote>` };
    }
    case 'rule':
      return { kind: 'rule', html: `<hr class="b b-rule u" data-u="${u}">` };
  }
}

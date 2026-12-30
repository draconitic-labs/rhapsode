// @ts-check
/**
 * markdown-it rules for the Obsidian-flavoured syntax the user's notes use:
 * `$maths$`, `$$display maths$$`, `[[wikilinks|shown]]`, `![[embeds|width]]` and `==highlights==`.
 */

const DOLLAR = 0x24;
const BACKSLASH = 0x5c;

/** True when the character at `pos` is escaped by an odd run of backslashes. */
function escaped(src, pos) {
  let n = 0;
  for (let i = pos - 1; i >= 0 && src.charCodeAt(i) === BACKSLASH; i--) n++;
  return n % 2 === 1;
}

function isSpace(code) {
  return code === 0x20 || code === 0x09 || code === 0x0a || Number.isNaN(code);
}

/**
 * `$...$`. The opening dollar must be followed by a non-space and the closing one preceded by a
 * non-space and not followed by a digit, so "$5 and $10" stays text (Pandoc's rule).
 */
function mathInline(state, silent) {
  const { src, pos, posMax } = state;
  if (src.charCodeAt(pos) !== DOLLAR || escaped(src, pos)) return false;
  const double = src.charCodeAt(pos + 1) === DOLLAR;
  const open = double ? 2 : 1;
  const start = pos + open;
  if (start >= posMax || isSpace(src.charCodeAt(start))) return false;

  let end = start;
  for (;;) {
    end = src.indexOf(double ? '$$' : '$', end);
    if (end === -1 || end >= posMax) return false;
    if (!escaped(src, end)) break;
    end++;
  }
  if (end === start || isSpace(src.charCodeAt(end - 1))) return false;
  const after = src.charCodeAt(end + open);
  if (!double && after >= 0x30 && after <= 0x39) return false;

  if (!silent) {
    const token = state.push('math_inline', 'math', 0);
    token.content = src.slice(start, end);
  }
  state.pos = end + open;
  return true;
}

/** `$$` on its own lines, or `$$ ... $$` on one line. */
function mathBlock(state, startLine, endLine, silent) {
  let pos = state.bMarks[startLine] + state.tShift[startLine];
  let max = state.eMarks[startLine];
  if (state.src.slice(pos, pos + 2) !== '$$') return false;
  if (silent) return true;

  let first = state.src.slice(pos + 2, max);
  let last = '';
  let next = startLine;
  let closed = false;

  if (first.trim().endsWith('$$') && first.trim().length >= 2) {
    first = first.trim().slice(0, -2);
    closed = true;
  }
  while (!closed) {
    next++;
    if (next >= endLine) break;
    pos = state.bMarks[next] + state.tShift[next];
    max = state.eMarks[next];
    if (pos < max && state.tShift[next] < state.blkIndent) break;
    const line = state.src.slice(pos, max);
    if (line.trim().endsWith('$$')) {
      last = line.slice(0, line.lastIndexOf('$$'));
      closed = true;
    }
  }

  state.line = next + 1;
  const token = state.push('math_block', 'math', 0);
  token.block = true;
  token.content = [first, state.getLines(startLine + 1, next, state.tShift[startLine], false), last]
    .map((part) => part.trim())
    .filter(Boolean)
    .join('\n');
  token.map = [startLine, state.line];
  return true;
}

/** `[[target|shown]]` and `![[file|width]]`. */
function wikilink(state, silent) {
  const { src, pos, posMax } = state;
  const embed = src.charCodeAt(pos) === 0x21; // !
  const at = embed ? pos + 1 : pos;
  if (src.charCodeAt(at) !== 0x5b || src.charCodeAt(at + 1) !== 0x5b) return false; // [[
  const close = src.indexOf(']]', at + 2);
  if (close === -1 || close > posMax) return false;
  const body = src.slice(at + 2, close);
  if (!body.trim() || body.includes('\n')) return false;

  if (!silent) {
    const bar = body.indexOf('|');
    const target = (bar === -1 ? body : body.slice(0, bar)).trim();
    const label = bar === -1 ? '' : body.slice(bar + 1).trim();
    if (embed) {
      const token = state.push('embed', '', 0);
      token.meta = { target, label };
    } else {
      const token = state.push('wikilink', '', 0);
      // A link to a heading shows the heading; a plain link shows the note's name.
      const shown = label || target.split('#').pop() || target;
      token.meta = { target, shown };
    }
  }
  state.pos = close + 2;
  return true;
}

/** `==highlight==`, with the inside parsed as inline Markdown. */
function mark(state, silent) {
  const { src, pos, posMax } = state;
  if (src.charCodeAt(pos) !== 0x3d || src.charCodeAt(pos + 1) !== 0x3d) return false; // ==
  const start = pos + 2;
  if (start >= posMax || isSpace(src.charCodeAt(start))) return false;
  const close = src.indexOf('==', start);
  if (close === -1 || close >= posMax || isSpace(src.charCodeAt(close - 1))) return false;

  if (!silent) {
    state.push('mark_open', 'mark', 1);
    state.pos = start;
    state.posMax = close;
    state.md.inline.tokenize(state);
    state.push('mark_close', 'mark', -1);
  }
  state.pos = close + 2;
  state.posMax = posMax;
  return true;
}

/** @param {import('markdown-it').default} md */
export function obsidianRules(md) {
  md.inline.ruler.before('escape', 'math_inline', mathInline);
  md.inline.ruler.before('link', 'wikilink', wikilink);
  md.inline.ruler.before('emphasis', 'mark', mark);
  md.block.ruler.before('fence', 'math_block', mathBlock, {
    alt: ['paragraph', 'reference', 'blockquote', 'list'],
  });
}

// @ts-check
/**
 * Inline trees flattened into runs, and runs cut into sentences.
 *
 * A run is one piece of text, maths or code with the formatting that applies to it. Working on
 * runs lets a sentence boundary fall inside bold or italic text without special cases, and gives
 * the speech stage and the stage renderer the same pieces to work from.
 */

/** @typedef {import('../types').Inline} Inline */
/**
 * @typedef {Object} Run
 * @property {'text'|'math'|'code'|'break'} t
 * @property {string} v  Text, TeX or code. Empty for a break.
 * @property {string[]} marks  Formatting, outermost first: em, strong, mark, del, link.
 */

/**
 * @param {Inline[]} inlines
 * @param {string[]} [marks]
 * @returns {Run[]}
 */
export function flatten(inlines, marks = []) {
  /** @type {Run[]} */
  const out = [];
  for (const n of inlines) {
    if (n.t === 'text') out.push({ t: 'text', v: n.v, marks });
    else if (n.t === 'code') out.push({ t: 'code', v: n.v, marks });
    else if (n.t === 'math') out.push({ t: 'math', v: n.tex, marks });
    else if (n.t === 'break') out.push({ t: 'break', v: '', marks });
    else if (n.t === 'wikilink' || n.t === 'link') out.push(...flatten(n.c, [...marks, 'link']));
    else out.push(...flatten(n.c, [...marks, n.t]));
  }
  return out;
}

// A full stop after one of these does not end a sentence.
const ABBREVIATIONS = new Set([
  'e.g', 'i.e', 'etc', 'vs', 'cf', 'fig', 'figs', 'eq', 'eqs', 'no', 'dr', 'mr', 'mrs', 'ms', 'prof',
  'st', 'al', 'approx', 'ch', 'sec', 'vol', 'pp', 'ca', 'resp', 'ex',
]);

// Words that begin a sentence and are never a surname.
const STARTERS = /^(?:The|A|An|It|Its|In|This|That|These|Those|Each|Every|When|Where|If|For|So|But|And|At|As|On|To|We|You|He|She|They|Then|Thus|Here|There|Both|All|No|Not|Only|Because|Since|While|After|Before|By|From|With|Without|One|Two|Three|How|What|Which|Why|Now|Use|Let|Find|Suppose|Set|Write|Take)\b/;

/**
 * Offsets in `text` just after each sentence. `text` is a run sequence joined together, with
 * every maths or code run replaced by one placeholder character.
 */
function boundaries(text) {
  /** @type {number[]} */
  const cuts = [];
  const re = /[.!?]+["'”’)\]]*\s+/g;
  let m;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    const next = text[end];
    if (next === undefined) break;
    // The next sentence starts with a capital, a digit, an opening quote or bracket, or maths.
    if (!/[A-Z0-9"'“‘(\[]/.test(next)) continue;
    if (text[m.index] === '.') {
      const before = /([A-Za-z.]+)$/.exec(text.slice(0, m.index))?.[1] ?? '';
      if (ABBREVIATIONS.has(before.toLowerCase())) continue;
      if (before === 'p' && /\d/.test(next)) continue; // a page number, as in "p. 4"
      // An initial, as in "J. Smith", but not the unit of "300 K. The gas" or the letter of "point P. Then".
      if (/^[A-Z]$/.test(before) && !/\d\s*$/.test(text.slice(0, m.index - 1)) && !STARTERS.test(text.slice(end))) continue;
    }
    cuts.push(end);
  }
  return cuts;
}

/**
 * Cuts runs into sentences. A hard line break also ends a sentence.
 * @param {Run[]} runs
 * @returns {Run[][]}
 */
export function sentences(runs) {
  let joined = '';
  for (const r of runs) joined += r.t === 'text' ? r.v : r.t === 'break' ? '\n' : '';
  const cuts = boundaries(joined);

  /** @type {Run[][]} */
  const out = [];
  /** @type {Run[]} */
  let current = [];
  const flush = () => {
    if (current.some((r) => r.t !== 'break' && r.v.trim())) out.push(trim(current));
    current = [];
  };

  let offset = 0;
  let cut = 0;
  for (const r of runs) {
    if (r.t === 'break') {
      flush();
      offset += 1;
      continue;
    }
    if (r.t !== 'text') {
      current.push(r);
      offset += 1;
      continue;
    }
    let from = 0;
    while (cut < cuts.length && cuts[cut] <= offset + r.v.length) {
      const at = cuts[cut] - offset;
      if (at > from) current.push({ ...r, v: r.v.slice(from, at) });
      flush();
      from = at;
      cut++;
    }
    if (from < r.v.length) current.push({ ...r, v: r.v.slice(from) });
    offset += r.v.length;
  }
  flush();
  return out;
}

/** Drops leading and trailing white space from a sentence's runs. */
function trim(/** @type {Run[]} */ runs) {
  const out = runs.map((r) => ({ ...r }));
  while (out.length && out[0].t === 'text' && !out[0].v.trim()) out.shift();
  while (out.length && out[out.length - 1].t === 'text' && !out[out.length - 1].v.trim()) out.pop();
  if (out.length && out[0].t === 'text') out[0].v = out[0].v.trimStart();
  const last = out[out.length - 1];
  if (last && last.t === 'text') last.v = last.v.trimEnd();
  return out;
}

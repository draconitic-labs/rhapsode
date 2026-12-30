// @ts-check
/**
 * TeX read aloud by rule.
 *
 * Four layers, in order:
 *   1. `FORMS`: whole expressions with a fixed reading, for notation a general engine gets wrong
 *      (chemical species, standard-state symbols).
 *   2. `REWRITE`: notation inside a larger expression put into a lecturer's words first
 *      (partial derivatives, del, degrees, concentrations).
 *   3. Speech Rule Engine with ClearSpeak rules, fed KaTeX's MathML.
 *   4. `CLEANUP`: fixes to the engine's wording.
 *
 * Extend these when a reading sounds wrong; tests/speech.test.js holds the readings that must
 * not change.
 */
import katex from 'katex';
import engine from 'speech-rule-engine';
import { cases, inWords, matrices, punctuation } from './groups.js';
import { unitsInTex } from './units.js';

/** @type {any} */
const sre = engine;

let ready = null;

/** Loads the speech rules. Call once before `speakMath`. */
export function mathSpeechReady() {
  ready ??= sre
    .setupEngine({ domain: 'clearspeak', style: 'default', locale: 'en', modality: 'speech' })
    .then(() => sre.engineReady());
  return ready;
}

/** Whole expressions (after `tidy`) with a fixed reading. */
const FORMS = [
  [/^\\Delta\s*G\^\{?\\circ\\prime\}?$/, 'delta G naught prime'],
  [/^\\Delta\s*G\^\{?\\circ\}?$/, 'delta G naught'],
  [/^\\Delta\s*G\^\{?\\ddagger\}?$/, 'delta G double dagger'],
  [/^K_\{?(?:\\mathrm\{)?eq\}?\}?$/, 'K e q'],
  [/^K_\{?(?:\\mathrm\{)?[Mm]\}?\}?$/, 'K M'],
  [/^V_\{?(?:\\mathrm\{|\\text\{)?max\}?\}?$/, 'V max'],
  [/^k_\{?(?:\\mathrm\{|\\text\{)?cat\}?\}?$/, 'k cat'],
  [/^\\mathrm\{p\}?K_\{?a\}?\}?$/, 'p K a'],
  [/^\\mathrm\{pH\}$/, 'p H'],
];

/** One symbol: a letter or a command such as \theta. */
const SYM = String.raw`(\\[A-Za-z]+|[A-Za-z])`;
/** Greek letters written as commands, by the names the reader speaks. */
const GREEK_NAMES = 'alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|phi|varphi|chi|psi|omega|Delta|Gamma|Lambda|Sigma|Omega|Phi|Psi|Theta';

/** Words placed in the expression for the engine to read as they are. */
const said = (words) => String.raw`\text{ ${words} }`;
const partial = (order) => `${said(`the ${order}partial derivative of`)}$1${said('with respect to')}$2`;

/** Notation rewritten in the TeX before the general engine reads the rest. Applied in order. */
const REWRITE = [
  [new RegExp(String.raw`\\frac\{\\partial\s*\^\{?2\}?\s*${SYM}\s*\}\{\\partial\s*${SYM}\s*\^\{?2\}?\}`, 'g'), partial('second ')],
  [new RegExp(String.raw`\\frac\{\\partial\s*${SYM}\s*\}\{\\partial\s*${SYM}\s*\}`, 'g'), partial('')],
  [new RegExp(String.raw`\\partial\s*${SYM}\s*/\s*\\partial\s*${SYM}`, 'g'), partial('')],
  [new RegExp(String.raw`\\frac\{\\partial\s*\^\{?2\}?\s*\}\{\\partial\s*${SYM}\s*\^\{?2\}?\}`, 'g'), `${said('the second partial derivative with respect to')}$1${said('of')}`],
  [new RegExp(String.raw`\\frac\{\\partial\s*\}\{\\partial\s*${SYM}\s*\}`, 'g'), `${said('the partial derivative with respect to')}$1${said('of')}`],
  [new RegExp(String.raw`\\partial\s*/\s*\\partial\s*${SYM}`, 'g'), `${said('the partial derivative with respect to')}$1`],
  [/\\nabla\s*\^\{?2\}?/g, said('del squared')],
  [/\\nabla\s*\\cdot/g, said('the divergence of')],
  [/\\nabla\s*\\times/g, said('the curl of')],
  [/\\nabla(?![A-Za-z])/g, said('del')],
  [/\\hbar(?![A-Za-z])/g, said('h bar')],
  // A letter the engine takes for a function, next to another letter: h f, h c, h ν, f λ.
  [/(?<![A-Za-z\\])([fgh])\s*(?=[A-Za-z]|\\(?:nu|lambda|omega|theta|alpha|beta)(?![A-Za-z]))/g, '$1\\text{ }'],
  // ⟨ψ|φ⟩ is an inner product.
  [/\\langle\s*((?:(?!\\rangle|\||\\mid)[\s\S])+?)\s*(?:\\mid|\|)\s*((?:(?!\\rangle|\||\\mid)[\s\S])+?)\s*\\rangle/g, `${said('the inner product of')}{$1}${said('and')}{$2}`],
  // ∂_t u is the t derivative of u.
  [/\\partial_\{?([a-z])\}?\s*(?=\\?[A-Za-z])/g, `${said('the')}{$1}${said('derivative of')}`],
  // The Laplace transform.
  [/\\mathcal\{L\}\s*\^\{?-1\}?\s*\\\{((?:(?!\\\}).)*)\\\}/g, `${said('the inverse Laplace transform of')}{$1}`],
  [/\\mathcal\{L\}\s*\\\{((?:(?!\\\}).)*)\\\}/g, `${said('the Laplace transform of')}{$1}`],
  // A numbered vector, x⁽¹⁾, and a derivative written with a number, y⁽ⁿ⁾.
  [/(?<![A-Za-z\\])([yufg])\s*\^\{\(([a-z])\)\}/g, `${said('the')}$2${said('th derivative of')}$1`],
  [/\^\{\((\w+)\)\}/g, '\\text{ }$1'],
  [new RegExp(String.raw`\\frac\{\\partial\s*\^\{?2\}?\s*${SYM}\s*\}\{\\partial\s*${SYM}\s*\\partial\s*${SYM}\s*\}`, 'g'), `${said('the mixed second partial derivative of')}$1${said('with respect to')}$2${said('and')}$3`],
  // f_y is a partial derivative.
  [/(?<![A-Za-z\\])f_\{?([xyt])\}?(?![A-Za-z0-9}])/g, `${said('the partial derivative of')}f${said('with respect to')}$1`],
  // A half as a subscript, as in a half-life.
  [/_\{?\s*1\s*\/\s*2\s*\}?/g, '_{\\text{one half}}'],
  // Angle brackets around one quantity are its average. A bar inside makes it a bra-ket: left alone.
  [/\\langle\s*((?:(?!\\langle|\\rangle|\||\\mid)[\s\S])+?)\s*\\rangle/g, `${said('the average of')}{$1}`],
  // A product whose left side is a vector is a dot or a cross product.
  [/(\\(?:vec|mathbf|hat)\{[^{}]+\}(?:_\{?[A-Za-z0-9]+\}?)?)\s*\\cdot(?![A-Za-z])/g, `$1${said('dot')}`],
  [/(\\(?:vec|mathbf|hat)\{[^{}]+\}(?:_\{?[A-Za-z0-9]+\}?)?)\s*\\times(?![A-Za-z])/g, `$1${said('cross')}`],
  [/\\binom\{([^{}]+)\}\{([^{}]+)\}/g, `{$1}${said('choose')}{$2}`],
  // A raised circle is degrees after a number and the standard state after a letter.
  [/(\d)\s*\^\{?\\circ\}?\s*(?:\\(?:mathrm|text)\{C\}|C(?![A-Za-z]))/g, `$1${said('degrees Celsius')}`],
  [/(\d)\s*\^\{?\\circ\}?/g, `$1${said('degrees')}`],
  [/([A-Za-z])\s*'\s*\^\{?\\circ\}?/g, `$1${said('naught prime')}`],
  [/([A-Za-z])\s*\^\{?\\circ\s*(?:\\prime|')\}?/g, `$1${said('naught prime')}`],
  [/([A-Za-z])\s*\^\{?\\circ\}?/g, `$1${said('naught')}`],
  // A word set upright: "\\mathrm{rms}" is said as the word, not letter by letter. Short names
  // in capitals (PRPP, ATP) are left for the engine, which spells them.
  [/\\(?:mathrm|rm)\{([a-z]{3,}(?:[ -][a-z]+)*)\}/g, '\\text{ $1 }'],
  // Square brackets straight after a capital letter apply an operator: L[y], W[y_1, y_2].
  [/(?<![\\A-Za-z])([A-Z]|\\mathcal\{[A-Z]\})\[([^\[\]]+)\]/g, `$1${said('of')}{$2}`],
  // Otherwise, square brackets around one species are its concentration: [S], [\mathrm{ES}].
  [/\[\s*(\\(?:mathrm|ce|text)\{[A-Za-z0-9]+\}|[A-Z][A-Za-z]{0,3})\s*\](?!\s*_)/g, `${said('the concentration of')}$1`],
];

const HALVES = { 2: ['half', 'halves'], 3: ['third', 'thirds'], 4: ['quarter', 'quarters'], 5: ['fifth', 'fifths'], 6: ['sixth', 'sixths'], 8: ['eighth', 'eighths'] };
const UNITS_OF = { 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven' };
/** "2/3" as "two thirds", for an exponent; anything unusual is left as "2 over 3". */
function fraction(a, b) {
  const words = HALVES[b];
  return words && UNITS_OF[a] ? `${UNITS_OF[a]} ${words[a === '1' ? 0 : 1]}` : `${a} over ${b}`;
}

/** Fixes to the engine's wording, applied in order. */
const CLEANUP = [
  [/\bnormal /g, ''],
  [/\bof open paren (.+?) close paren\b/g, 'of $1'],
  [/\bopen paren\b/g, ''],
  [/\bclose paren\b/g, ''],
  [/(\S+) ⃗/g, 'vector $1'],
  [/\bl n\b/g, 'natural log'],
  [/\bl o g\b/g, 'log'],
  [/\btriangle\b/g, 'delta'],
  [/\blamda\b/g, 'lambda'],
  [/\bright arrow\b/g, 'goes to'],
  [/\bleft right arrow\b/g, 'is in equilibrium with'],
  [/\braised to the (.+?) power\b/g, 'to the $1'],
  [/\bto the negative (\S+) power\b/g, 'to the negative $1'],
  [/\bto the (\w+)-th power\b/g, 'to the $1'],
  [/\bprime prime prime\b/g, 'triple prime'],
  [/\bprime prime\b/g, 'double prime'],
  [/\bsub 0\b/g, 'naught'],
  [/\bsub (\d+)\b/g, '$1'],
  [/\bdivided by\b/g, 'over'],
  [/\blim over (.+?) of\b/g, 'the limit as $1 of'],
  [/\bdot above\b/g, 'dot'],
  [/\btwo dots\b/g, 'double dot'],
  [/ ˉ/g, ' bar'],
  [/\br-(\w+)\b/g, 'R $1'],
  [/\balmost equals\b/g, 'is approximately'],
  [/\b(period|comma)$/g, ''],
  // A spoken comma is a pause; the word itself is never said.
  [/\s*\bcomma\b/g, ','],
  [/\bscript ([A-Z])\b/g, '$1'],
  // Two constants everyone says without "sub".
  [/\bk sub B\b/g, 'k B'],
  [/\bN sub A\b/g, 'N A'],
  [/\bsub one half\b/g, 'one half'],
  // A number and a capital letter said as a function call: "H 2 of O".
  [/\b(\d+) of (?=[A-Z]\b)/g, '$1 '],
  [/\bto the (negative )?(\d+) over (\d+)\b(?: power)?/g, (_, minus, a, b) => `to the ${minus ?? ''}${fraction(a, b)} power`],
  // "10 to the 25th", "c to the fourth".
  [/\bto the (\d+(?:st|nd|rd|th)|fourth|fifth|sixth|seventh|eighth|ninth|tenth) power\b/g, 'to the $1'],
  // A one-sided limit: t → 0⁺.
  [/(\S+) to the plus\b/g, '$1 from the right'],
  [/(\S+) to the minus\b/g, '$1 from the left'],
  // "R the cosine of" is how the engine joins a factor to a function.
  [/(?<=\w)(?<!\b(?:equals|plus|minus|times|over|of|by|and|is|negative|to|than|quantity|or|from|cross|dot)) the (cosine|sine|tangent|secant|cosecant|cotangent|hyperbolic \w+) of\b/g, ' $1 of'],
  [/\bpercent sign\b/g, 'percent'],
  [/, dot dot dot, /g, ', up to '],
  [/\blong right double arrow\b/g, 'which gives'],
  [/\bright double arrow\b/g, 'which gives'],
  [/\blong left right double arrow\b|\bleft right double arrow\b/g, 'is equivalent to'],
  [/\blong goes to\b/g, 'goes to'],
  [/\b(?:right harpoon over left harpoon|left right harpoon\w*)\b/g, 'is in equilibrium with'],
  [/\bequals colon\b/g, 'which we call'],
  [/\bcolon equals\b/g, 'is defined as'],
  [/\s*\bcolon\b/g, ','],
  [/\b(?:(?:to the|sub) )?asterisk\b/g, 'star'],
  [/\bcap (?=[A-Z]\b)/g, ''],
  [/\blim of\b/g, 'the limit of'],
  [/\bpartial differential\b/g, 'partial'],
  [/\bis a member of\b/g, 'is in'],
  [/\bis not a member of\b/g, 'is not in'],
  [/\bthe (negative )?(\S+)-th power of (\S+)/g, '$3 to the $1$2'],
  [/\bis identical to\b/g, 'is defined as'],
  [/\s{2,}/g, ' '],
  [/\bplus plus\b/g, 'plus, plus'], // NAD⁺ + H⁺
];

const UPPER = /^[A-Z][a-z]?$/;

/**
 * A chemical formula inside \mathrm{...} or \ce{...}, read symbol by symbol: H_2O is "H 2 O",
 * NAD^+ is "N A D plus", Ca^{2+} is "C a 2 plus".
 */
function chemical(tex) {
  const m = /^\\(?:mathrm|ce|text)\{([A-Za-z0-9_^{}+\-()]+)\}$/.exec(tex);
  if (!m) return null;
  const body = m[1];
  if (!/[A-Z]/.test(body) || !/[_^0-9+\-]/.test(body)) return null;
  /** @type {string[]} */
  const words = [];
  const charge = (s) => s.replace(/\+/g, ' plus').replace(/-/g, ' minus').trim();
  // A charge is a sign that ends the formula: the hyphen of N^5-CAIR is not one.
  const re = /([A-Z][a-z]?)|_\{?(\d+)\}?|\^\{?(\d*[+\-]+)\}?(?![A-Za-z])|(\d+)|([()])/g;
  let last = 0;
  let t;
  while ((t = re.exec(body))) {
    if (t.index !== last) return null;
    last = re.lastIndex;
    if (t[1]) words.push(...(UPPER.test(t[1]) ? t[1].split('') : [t[1]]));
    else if (t[2]) words.push(t[2]);
    else if (t[3]) words.push(charge(t[3]));
    else if (t[4]) words.push(t[4]);
  }
  return last === body.length ? words.join(' ').toUpperCase().replace(/ PLUS/g, ' plus').replace(/ MINUS/g, ' minus') : null;
}

/**
 * One species of a reaction, in words: H_2O is "H 2 O", \beta-... keeps its Greek name, PP_i is
 * "P P i", plain words are left as they are.
 */
function species(token) {
  let t = token
    .replace(/\\(?:text|mathrm|rm|ce)\{([^{}]*)\}/g, '$1')
    .replace(/\{-\}/g, '-')
    .replace(/\{\}/g, '')
    .replace(/^\s*\+\s*/, 'plus ')
    .replace(/\\(?:,|;|:|!| |quad|qquad)/g, ' ')
    .replace(new RegExp(`\\\\(${GREEK_NAMES})(?![A-Za-z])`, 'g'), (_, name) => name.replace(/^var/, '').toLowerCase())
    .replace(/\s+/g, ' ')
    .trim();
  if (!/[_^]/.test(t)) return t;
  const formula = chemical(`\\mathrm{${t}}`);
  if (formula) return formula;
  return t
    .replace(/_\{?([A-Za-z0-9]+)\}?/g, ' $1')
    .replace(/\^\{?(\d*)([+\-])\}?(?![A-Za-z])/g, (_, n, sign) => ` ${n} ${sign === '+' ? 'plus' : 'minus'}`)
    .replace(/\^\{?([A-Za-z0-9]+)\}?/g, ' $1')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The reactants or products on one line. Preserve a plus that continues the preceding row. */
function speciesList(side) {
  return side.trim().split(/\s+\+\s+/).map(species).filter(Boolean).join(' plus ').replace(/\bplus plus\b/g, 'plus, plus');
}

/** Arrows of a reaction, each with its words. */
const ARROWS = /\\(?:longrightarrow|rightarrow|to|xrightarrow\{[^{}]*\}|rightleftharpoons|leftrightarrow|longleftrightarrow|leftharpoons)(?![A-Za-z])/g;

/** Whether `s` is balanced and has no closing brace before its opening one. */
function balanced(s) {
  let depth = 0;
  for (const ch of s) {
    if (ch === '{') depth++;
    else if (ch === '}' && --depth < 0) return false;
  }
  return depth === 0;
}

/**
 * A whole reaction written as one \mathrm{...}, such as \mathrm{PRPP + glutamine + H_2O \to GAR}: species
 * joined by "plus" and an arrow. Reading it letter by letter is what a general engine would do.
 */
function reactionWords(tex) {
  const m = /^\\mathrm\{([\s\S]*)\}$/.exec(tex.trim());
  if (!m || !balanced(m[1])) return null;
  const body = m[1];
  // One species is read the same way when it is a name and not a formula: N^{10}-formyl-THF.
  if (!new RegExp(ARROWS.source).test(body)) return /\\text\{-\}|[a-z]{4}/.test(body) && !/[=<>/]|\\(?:frac|cdot)/.test(body) ? speciesList(body) : null;
  // Split at arrows, then each side at plus signs that are not inside braces.
  const sides = body.split(new RegExp(ARROWS.source, 'g'));
  const arrows = body.match(new RegExp(ARROWS.source, 'g')) ?? [];
  const words = [];
  for (const [i, side] of sides.entries()) {
    words.push(speciesList(side));
    if (i < arrows.length) words.push(/rightleftharpoons|leftrightarrow|leftharpoons/.test(arrows[i]) ? 'is in equilibrium with' : 'goes to');
  }
  return punctuation(words.join(' '));
}

/**
 * Names and formulas set upright inside a larger expression, as words: \mathrm{serine + NADH} is
 * "serine plus NADH". A lone symbol (\mathrm{d}, \mathrm{ES}) is left for the engine.
 */
function upright(tex) {
  let out = '';
  let i = 0;
  const re = /\\mathrm\{/g;
  let m;
  while ((m = re.exec(tex))) {
    if (m.index < i) continue;
    let depth = 1;
    let j = re.lastIndex;
    for (; j < tex.length && depth; j++) depth += tex[j] === '{' ? 1 : tex[j] === '}' ? -1 : 0;
    const body = tex.slice(re.lastIndex, j - 1);
    const scripted = /[_^]\{?\s*$/.test(tex.slice(0, m.index));
    const named = !scripted && !/\\(?:frac|cdot|times)|\//.test(body) && (/[a-z]{4}|\s\+\s|\\text|\{-\}/.test(body) || (/[_^]/.test(body) && chemical(`\\mathrm{${body}}`)));
    if (named) {
      const words = reactionWords(`\\mathrm{${body}}`) ?? speciesList(body);
      out += tex.slice(i, m.index) + said(words.replace(/[\\{}$%#&_^]/g, ' '));
      i = j;
    }
    re.lastIndex = named ? j : m.index + 1;
  }
  return out + tex.slice(i);
}

/** Text outside \text{...}, where a slash is a division the general engine reads as a function call. */
function overs(tex) {
  return tex.replace(/(\\text\{[^{}]*\})|\//g, (whole, text) => text ?? '\\text{ over }');
}

/** Removes TeX that carries layout, not meaning. */
function tidy(tex) {
  return tex
    .replace(/\\tag\*?\{[^}]*\}/g, '')
    .replace(/\\label\{[^}]*\}/g, '')
    .replace(/\\(?:(?:displaystyle|textstyle|limits|nolimits|quad|qquad)(?![A-Za-z])|[,;!: ])/g, ' ')
    // {\rm tot} and \mathbf p are the same as \mathrm{tot} and \mathbf{p}.
    .replace(/\{\\rm\s+([^{}]*)\}/g, '{\\mathrm{$1}}')
    .replace(/\\(mathbf|mathrm|mathcal|mathbb|boldsymbol|text)\s+([A-Za-z0-9])/g, '\\$1{$2}')
    .replace(/_\s*\{?\s*\\(max|min)(?![A-Za-z])\s*\}?/g, '_{\\text{$1}}')
    .replace(/\\([lr])vert(?![A-Za-z])/g, '|')
    .replace(/\\(?:left|right)\s*\./g, '')
    .replace(/\\(?:left|right|[bB]igg?[lrm]?)(?![A-Za-z])/g, '')
    .replace(/\\boxed\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}/g, '$1')
    // A brace under or over part of an expression is shown; its label is not read.
    .replace(/\\(?:under|over)brace\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}(?:[_^]\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})?/g, '{$1}')
    // "E_\\text{tot}" without its braces is the same as "E_{\\text{tot}}".
    .replace(/([_^])\\(text|mathrm|rm)\{([^{}]*)\}/g, '$1{\\$2{$3}}')
    .replace(/[.,;]\s*$/, '')
    .trim();
}

/** Rows of an aligned-style environment, or the expression itself. */
function rows(tex) {
  const m = /^([\s\S]*?)\\begin\{(aligned|align\*?|gathered|gather\*?|split)\}(?:\[[a-z]\])?([\s\S]*?)\\end\{\2\}([\s\S]*)$/.exec(tex.trim());
  if (!m) return [tex];
  const edge = (s) => s.replace(/\\(?:left|right)\s*(?:\\[{}]|[.()[\]])|\\[{}]\s*$/g, '').trim();
  return [edge(m[1]), ...m[3].split(/\\\\(?:\[[^\]]*\])?/).map((r) => r.replace(/&/g, ' ').trim()), ...rows(edge(m[4]))].filter(Boolean);
}

/**
 * "the fraction with numerator A and denominator B" said the way it is at a board: "A over B",
 * or "A, all over B" when A is more than a couple of words and not a derivative. Innermost
 * fractions first.
 */
function fractions(speech) {
  const inner = /the fraction with numerator ((?:(?!the fraction with numerator).)+?) and denominator /;
  for (let i = 0; i < 12 && inner.test(speech); i++) {
    speech = speech.replace(inner, (_, top) => (top.trim().split(/\s+/).length <= 2 || /^d /.test(top) ? `${top} over ` : `${top}, all over `));
  }
  return speech;
}

/** @type {Map<string, string>} */
const cache = new Map();
/** What the speech rule engine made of a formula: the slow step, and mostly the same for a voice and a caption. @type {Map<string, string>} */
const engineSaid = new Map();

/** Bold capitals that are vectors in physics; any other bold capital is read as its letter. */
const VECTORS = /[a-zEBFDHJLPS]/;

function speakOne(source, phrased) {
  const tex = tidy(source);
  if (!tex) return '';
  for (const [pattern, reading] of FORMS) if (/** @type {RegExp} */ (pattern).test(tex)) return /** @type {string} */ (reading);
  const reaction = reactionWords(tex);
  if (reaction) return reaction;
  const chem = chemical(tex);
  if (chem) return chem;

  let lectured = upright(matrices(unitsInTex(tex)));
  for (const [pattern, to] of REWRITE) lectured = lectured.replace(/** @type {RegExp} */ (pattern), /** @type {string} */ (to));
  // A bold letter is a vector, said as one. Script letters are said as plain ones.
  lectured = lectured
    .replace(/\\(?:mathbf|boldsymbol|bm)\{([^{}]*)\}/g, (_, v) => (v.trim() === '0' ? said('the zero vector') : v.trim().length === 1 && VECTORS.test(v) ? `\\vec{${v}}` : `{${v}}`))
    .replace(/\\(?:mathcal|mathscr)\{([^{}]*)\}/g, '{$1}');
  lectured = overs(inWords(lectured, phrased));
  // A subscript that is a word names the quantity: k_{cat} is "k cat", not "k sub c a t".
  /** @type {Set<string>} */
  const names = new Set();
  lectured = lectured.replace(/_\{\s*(?:\\(?:mathrm|text|rm)\{\s*([A-Za-z]{2,})\s*\}|([A-Za-z]{3,}|eq))\s*\}/g, (_, upright, bare) => {
    names.add(upright ?? bare);
    return `_{\\text{${upright ?? bare}}}`;
  });

  let speech = engineWords(lectured);
  if (!speech) return '';
  for (const name of names) speech = speech.replaceAll(`sub ${name}`, name);
  speech = fractions(speech);
  for (const [pattern, to] of CLEANUP) speech = speech.replace(/** @type {RegExp} */ (pattern), /** @type {any} */ (to));
  return punctuation(speech);
}

/** TeX to the speech rule engine's own words, or '' when the TeX cannot be parsed. */
function engineWords(tex) {
  const hit = engineSaid.get(tex);
  if (hit !== undefined) return hit;
  let mathml;
  try {
    mathml = katex
      .renderToString(tex, { output: 'mathml', throwOnError: true, displayMode: true, strict: false })
      .replace(/^<span class="katex">/, '')
      .replace(/<\/span>$/, '')
      .replace(/<annotation[\s\S]*?<\/annotation>/, '');
  } catch {
    engineSaid.set(tex, '');
    return '';
  }
  const words = String(sre.toSpeech(mathml));
  engineSaid.set(tex, words);
  return words;
}

/** Pieces of one line that stand apart: two equations with a wide space between them. */
function pieces(tex) {
  /** @type {string[]} */
  const out = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < tex.length; i++) {
    if (tex[i] === '{') depth++;
    else if (tex[i] === '}') depth--;
    else if (tex[i] === '\\') {
      const name = /^\\([A-Za-z]+|.)/s.exec(tex.slice(i))?.[0] ?? '\\';
      if (name === '\\begin') depth++;
      else if (name === '\\end') depth--;
      else if (depth === 0 && (name === '\\quad' || name === '\\qquad')) {
        out.push(tex.slice(from, i));
        from = i + name.length;
      }
      i += name.length - 1;
    }
  }
  out.push(tex.slice(from));
  return out.map((p) => p.trim().replace(/[,;.]$/, '')).filter(Boolean);
}

/** A line of the expression: pieces apart, functions by cases taken case by case. */
function speakLine(tex, phrased) {
  const byCases = cases(tex);
  if (byCases) {
    const parts = byCases.rows.map(([value, when]) => {
      const condition = (when ?? '').replace(/^\\text\{\s*(?:if|for|when)?\s*([^{}]*)\}/, '\\text{$1}').replace(/^\\text\{\s*\}/, '');
      const reading = speakOne(value.replace(/,\s*$/, ''), phrased);
      if (!condition.trim()) return reading;
      const words = speakOne(condition, phrased);
      return /^(?:otherwise|else)/.test(words) ? `${reading} otherwise` : `${reading} if ${words}`;
    });
    return [byCases.before && speakOne(byCases.before, phrased), parts.join('; '), byCases.after && speakOne(byCases.after, phrased)].filter(Boolean).join(' ');
  }
  return pieces(tex)
    .map((p) => speakOne(p, phrased))
    .filter(Boolean)
    .join('; ')
    .replace(/;\s*(and|or|where|with|so|for|if|when|but|then|that is|hence|thus);?\s+/g, ', $1 ')
    .replace(/(?:;\s*)?\b(which gives|goes to|is equivalent to|is in equilibrium with)\s*;/g, ', $1');
}

/**
 * @param {string} tex
 * @param {{ phrased?: boolean }} [how] `phrased` is for a voice: it pauses between the long terms of a
 *   long expression, which a caption does not need.
 * @returns {string} The reading, or '' when the TeX cannot be parsed.
 */
export function speakMath(tex, { phrased = false } = {}) {
  const key = `${phrased ? 1 : 0}${tex}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const speech = rows(matrices(tex.replace(/\\tag\*?\{[^}]*\}|\\label\{[^}]*\}/g, '')).trim())
    .map((line) => speakLine(line, phrased))
    .filter(Boolean)
    .join('; ')
    // A line of a derivation that carries on from the one above it.
    .replace(/;\s+(equals|is (?:less|greater|approximately|defined)|plus|minus|which gives|goes to)\b/g, ', $1');
  cache.set(key, speech);
  return speech;
}

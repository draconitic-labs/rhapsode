// @ts-check
/**
 * Runs to words: what a caption shows and what a voice engine is sent.
 *
 * `displayOf` keeps the text as written, with maths replaced by its reading.
 * `spokenOf` goes further: symbols are named and abbreviations expanded, so an engine never meets
 * a character it has to guess at.
 */
import { speakMath } from './math.js';
import { unitsInText } from './units.js';

/** @typedef {import('./runs.js').Run} Run */

/** Symbols and abbreviations in running text, applied in order. */
const TEXT_RULES = [
  [/\bC\+\+(?=\d|\b|\W|$)/g, 'C plus plus '],
  [/\be\.g\.,?/g, 'for example,'],
  [/\bi\.e\.,?/g, 'that is,'],
  [/\bvs\.?(?=\s)/g, 'versus'],
  [/\betc\./g, 'et cetera.'],
  [/\bFigs?\.\s*(?=\d)/g, 'Figure '],
  [/\bEqs?\.\s*(?=\d)/g, 'Equation '],
  [/\bpp\.\s*(?=\d)/g, 'pages '],
  [/\bp\.\s*(?=\d)/g, 'page '],
  [/\b(Figure|Table) (\d+)–(\d+)/g, '$1 $2-$3'], // one figure's number, not a range
  [/(\d)\s*–\s*(\d)/g, '$1 to $2'],
  [/\s+[—–]\s+/g, ', '],
  [/—/g, ', '],
  [/\s+·\s+/g, ', '],
  [/\s*(?:→|⟶|->)\s*/g, ' to '],
  [/\s*(?:⇌|↔|<->)\s*/g, ' in equilibrium with '],
  [/\s*≈\s*/g, ' approximately '],
  [/\s*≠\s*/g, ' not equal to '],
  [/\s*≤\s*/g, ' at most '],
  [/\s*≥\s*/g, ' at least '],
  [/\s*×\s*/g, ' times '],
  [/\s*±\s*/g, ' plus or minus '],
  // A prime on a letter or a number, as chemists and geometers write it: 5′ is "5 prime".
  [/(?:″|′′)-?/g, ' double prime '],
  [/(?<=[\p{L}\p{N}])′-?/gu, ' prime '],
  // A signed number: an oxidation state of +2 or −1.
  [/(^|[\s(])\+(?=\d)/g, '$1plus '],
  [/(^|[\s(])[−-](?=\d)/g, '$1minus '],
  [/\s+−\s+/g, ' minus '],
  [/−(?=\d)/g, ' minus '],
  [/(?<=[\p{L}\d])\^\s*/gu, ' to the '],
  [/\bthe the\b/g, 'the'],
  [/\bthe quantity ([^,.;]+?) th\b/g, '$1 th'], // $(n-1)$th
  [/§§\s*(?=\d)/g, 'Sections '],
  [/§\s*(?=\d)/g, 'Section '],
  [/[∎■□]/g, ' '], // the end of a proof
  [/∴/g, 'therefore'],
  [/[•▪◦]/g, ' '],
  [/(?<=\p{L})·(?=\p{L})/gu, ' '],
  [/°C\b/g, ' degrees Celsius'],
  [/°/g, ' degrees'],
  [/\s+=\s+/g, ' equals '],
  [/\s+\+\s+/g, ' plus '],
  [/\s+&\s+/g, ' and '],
  [/(\d)%/g, '$1 percent'],
  [/[“”]/g, '"'],
  [/[‘’]/g, "'"],
  [/…/g, '...'],
  [/[*_`#]/g, ' '],
];

/** An atom or a ring position, with whatever marks it: C, C4, Cα, C1′. */
const ATOM = '[A-Z][a-z]?[\\d₀-₉α-ω]*′?';
/** Dashes, bonds and standard-state marks, read before any symbol is named. */
const MARKS = [
  [new RegExp(`(?<![\\p{L}])(${ATOM})=(${ATOM})(?: double)? bond\\b`, 'gu'), '$1 $2 double bond'],
  [new RegExp(`(?<![\\p{L}])(${ATOM})=(${ATOM})(?![\\p{L}])`, 'gu'), '$1 double bond $2'],
  [new RegExp(`(?<![\\p{L}])(${ATOM})≡(${ATOM})(?![\\p{L}])`, 'gu'), '$1 triple bond $2'],
  // ΔG°′ and E°: the standard state, not degrees.
  [/(?<=\p{L})°\s?[′']/gu, ' naught prime'],
  [/(?<=\p{L})°(?!\s?[CF]\b)/gu, ' naught'],
  // A dash joining two names or two atoms: the C–N bond, the Rayleigh–Jeans law.
  [/\)–\(/g, ') to ('],
  [/(?<=[\p{L}\p{N}′)\]⁺⁻])–(?=[\p{L}(\[])/gu, '-'],
  [/(?<=[\p{L})])–(?=[\d⁰¹²³⁴-⁹])/gu, '-'],
  [/(?<=[\p{L}₀-₉])–(?=[\s.,;)])/gu, ''],
  [/(?<=[\p{L}])∴(?=\p{L})/gu, '-'],
  [/⁺⁺/g, '²⁺'],
  [/(?<=\d)−(?=[),.;])/g, ' minus'],
  [/(^|[\s("“])−(?=\p{L})/gu, '$1minus '],
  [/(^|[\s("“])\+(?=\p{L})/gu, '$1plus '],
  [/(?<=\p{L})·(?=[\s.,;)])/gu, ' radical'],
  [/↑\s*/g, 'increased '],
  [/↓\s*/g, 'decreased '],
  [/(^|[\s(])–(?=\p{L})/gu, '$1'], // the –SH group
];

const SUPERSCRIPT = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁺': ' plus', '⁻': ' minus' };
const SUBSCRIPT = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9', '₊': ' plus', '₋': ' minus', ᵢ: 'i', ₐ: 'a', ₑ: 'e', ₙ: 'n', ₖ: 'k', ₘ: 'm', ₓ: 'x', ₜ: 't', ₚ: 'p', ₛ: 's' };
const GREEK = {
  α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', ζ: 'zeta', η: 'eta', θ: 'theta', κ: 'kappa',
  λ: 'lambda', μ: 'mu', ν: 'nu', ξ: 'xi', π: 'pi', ρ: 'rho', σ: 'sigma', τ: 'tau', φ: 'phi', χ: 'chi',
  ψ: 'psi', ω: 'omega', Δ: 'delta', Σ: 'sigma', Ω: 'omega', Γ: 'gamma', Λ: 'lambda', Φ: 'phi', Ψ: 'psi', Θ: 'theta',
};

function nameSymbols(text) {
  let out = '';
  let raised = null; // the kind of small digit just before, so B₁₂ is "B 12" and O₇³⁻ is not "O 73 minus"
  for (const ch of text) {
    const small = SUPERSCRIPT[ch] ?? SUBSCRIPT[ch];
    const kind = small === undefined || !/^\d$/.test(small) ? null : ch in SUPERSCRIPT ? 'up' : 'down';
    if (small !== undefined) out += (kind && raised === kind ? '' : ' ') + small;
    // Spaced from letters beside it, but left joined to a hyphen: "5-phospho-α-D-ribosyl".
    else if (ch in GREEK) out += (/[\p{L}\p{N}]$/u.test(out) ? ' ' : '') + GREEK[ch] + ' ';
    else if (ch === '-' && /[a-z] $/.test(out)) out = out.trimEnd() + ch;
    else out += ch;
    raised = kind;
  }
  return out;
}

/** The sentence as a caption shows it. */
export function displayOf(/** @type {Run[]} */ runs) {
  let out = '';
  for (const r of runs) {
    if (r.t === 'text' || r.t === 'code') out += r.v;
    else if (r.t === 'math') out += speakMath(r.v) || r.v;
    else out += ' ';
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** A web address written out is said as its site alone: nobody follows the rest by ear. */
const ADDRESS = /\bhttps?:\/\/(?:www\.)?([^\s/)>\]"”]+)(?:\/[^\s)>\]"”]*?)?(?=[.,;:!?]*(?:[\s)>\]"”]|$))/g;

/** Units in a piece of text. A unit may follow a number that a piece of maths ended with. */
function units(before, text) {
  if (!/(?:\d|\d(?:st|nd|rd|th)|\b(?:fourth|fifth|sixth|seventh|eighth|ninth|tenth))\s*$/.test(before) || !/^\s*[A-Za-zµμÅΩ]/.test(text)) return unitsInText(text);
  const one = /(?:^|[^\d.,])1\s*$/.test(before);
  const joined = unitsInText(`${one ? 1 : 2}${/^\s/.test(text) ? '' : ' '}${text}`);
  return ' ' + joined.slice(1).trimStart();
}

/** "for all t ≥ 0" is "for all t greater than or equal to 0": the verb belongs to a whole clause. */
function clause(before, reading) {
  if (!/\b(?:for|all|any|every|each|some|with|when all|component|at)\s*$/i.test(before)) return reading;
  return reading.replace(/^((?:(?!\bequals\b).)*?) is (?=(?:greater|less|much) than|much (?:greater|less)|not equal)/, '$1 ');
}

/** Code inside a sentence, said as one programmer says it to another: `rg -u src/app.js` is "rg dash u src slash app dot js". */
function codeAloud(code) {
  return code
    .replace(/(^|\s)--(?=\w)([\w-]+)/g, (_, gap, name) => `${gap}dash dash ${name.replace(/-/g, ' ')}`)
    .replace(/(^|\s)-([A-Za-z]{1,4})(?=\s|$)/g, (_, gap, flags) => `${gap}dash ${[...flags].join(' ')}`)
    .replace(/(^|\s)-(?=[A-Za-z])/g, '$1dash ')
    .replace(/(?<=\w)\.(?=[A-Za-z])|(^|[\s/])\.(?=[A-Za-z])/g, '$1 dot ')
    .replace(/(?<=\w)\/(?=\w)/g, ' slash ')
    .replace(/\s*(?:===?|:=)\s*/g, ' equals ')
    .replace(/(?<=\w)=(?=\w)/g, ' equals ')
    .replace(/[_./\\(){}\[\]<>=:;]+/g, ' ');
}

/** The sentence as a voice engine receives it, before pronunciations are applied. */
export function spokenOf(/** @type {Run[]} */ runs) {
  let out = '';
  for (const r of runs) {
    if (r.t === 'text') out += units(out, r.v.replace(ADDRESS, '$1'));
    else if (r.t === 'code') out += codeAloud(r.v);
    else if (r.t === 'math') out += ' ' + clause(out, speakMath(r.v, { phrased: true })) + ' ';
    else out += ' ';
  }
  // "$t$-axis" is one word: do not leave the hyphen hanging after the reading of the maths.
  out = out.replace(/ -(?=\p{L})/gu, '-');
  for (const [pattern, to] of MARKS) out = out.replace(/** @type {RegExp} */ (pattern), /** @type {string} */ (to));
  out = nameSymbols(out);
  for (const [pattern, to] of TEXT_RULES) out = out.replace(/** @type {RegExp} */ (pattern), /** @type {string} */ (to));
  return out
    .replace(/(?<!\bC )\bplus\s+plus\b/g, 'plus, plus') // NAD⁺ + NADH
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?)\]])/g, '$1')
    .replace(/([(\[])\s+/g, '$1')
    .replace(/,\s*,/g, ',')
    .replace(/[,;]+([.;:!?])/g, '$1')
    .trim();
}

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];

/** "3." read as "Three." so a listener hears where a numbered list is. */
export function spokenMarker(marker) {
  const n = Number.parseInt(marker, 10);
  if (!Number.isFinite(n)) return '';
  const word = NUMBER_WORDS[n] ?? String(n);
  return word[0].toUpperCase() + word.slice(1) + '.';
}

// @ts-check
/**
 * Units of measurement in words. "9.8 m/s²" is nine point eight meters per second squared.
 *
 * A unit is read only where a number comes right before it, so a variable named T, K or m is
 * never mistaken for one.
 */

/** Unit symbol to [singular, plural]. Symbols that are the same either way are written once. */
const WORDS = {
  m: ['meter', 'meters'], km: ['kilometer', 'kilometers'], cm: ['centimeter', 'centimeters'], mm: ['millimeter', 'millimeters'],
  µm: ['micrometer', 'micrometers'], nm: ['nanometer', 'nanometers'], pm: ['picometer', 'picometers'], fm: ['femtometer', 'femtometers'], Å: ['angstrom', 'angstroms'],
  s: ['second', 'seconds'], ms: ['millisecond', 'milliseconds'], µs: ['microsecond', 'microseconds'], ns: ['nanosecond', 'nanoseconds'], ps: ['picosecond', 'picoseconds'],
  g: ['gram', 'grams'], kg: ['kilogram', 'kilograms'], mg: ['milligram', 'milligrams'], µg: ['microgram', 'micrograms'],
  J: ['joule', 'joules'], kJ: ['kilojoule', 'kilojoules'], MJ: ['megajoule', 'megajoules'], cal: ['calorie', 'calories'], kcal: ['kilocalorie', 'kilocalories'],
  eV: ['electron volt', 'electron volts'], keV: ['kilo electron volt', 'kilo electron volts'], MeV: ['mega electron volt', 'mega electron volts'], GeV: ['giga electron volt', 'giga electron volts'],
  K: ['kelvin', 'kelvin'], mol: ['mole', 'moles'], mmol: ['millimole', 'millimoles'], µmol: ['micromole', 'micromoles'],
  M: ['molar', 'molar'], mM: ['millimolar', 'millimolar'], µM: ['micromolar', 'micromolar'], nM: ['nanomolar', 'nanomolar'],
  N: ['newton', 'newtons'], Pa: ['pascal', 'pascals'], kPa: ['kilopascal', 'kilopascals'], atm: ['atmosphere', 'atmospheres'], bar: ['bar', 'bars'],
  V: ['volt', 'volts'], mV: ['millivolt', 'millivolts'], A: ['ampere', 'amperes'], C: ['coulomb', 'coulombs'], Ω: ['ohm', 'ohms'], T: ['tesla', 'teslas'],
  Hz: ['hertz', 'hertz'], kHz: ['kilohertz', 'kilohertz'], MHz: ['megahertz', 'megahertz'], GHz: ['gigahertz', 'gigahertz'], W: ['watt', 'watts'], kW: ['kilowatt', 'kilowatts'], MW: ['megawatt', 'megawatts'],
  L: ['liter', 'liters'], mL: ['milliliter', 'milliliters'], µL: ['microliter', 'microliters'], rad: ['radian', 'radians'], u: ['u', 'u'], Da: ['dalton', 'daltons'], kDa: ['kilodalton', 'kilodaltons'],
};
/** In prose, only these single letters are safe to read as units; others are too often something else. */
const PROSE_SINGLES = new Set(['m', 's', 'g', 'J', 'K', 'N', 'V', 'W', 'M']);

const SUPERSCRIPT = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁻': '-', '⁺': '' };
const plainPowers = (s) => s.replace(/[⁰¹²³⁴⁻⁺]+/g, (m) => '^' + [...m].map((c) => SUPERSCRIPT[c]).join(''));

/** One symbol with its power: [name, power], or null. */
function symbol(token) {
  const m = /^([A-Za-zµμÅΩ]+)(?:\^?\{?(-?\d+)\}?)?$/.exec(token.replace('μ', 'µ'));
  if (!m || !(m[1] in WORDS)) return null;
  return { name: m[1], power: m[2] === undefined ? 1 : Number(m[2]) };
}

/** "second squared", "square meter": the words of one symbol at a power. */
function words({ name, power }, plural) {
  const [one, many] = WORDS[name];
  const base = plural ? many : one;
  const p = Math.abs(power);
  if (p === 1) return base;
  if (p === 2 && ['m', 'km', 'cm', 'mm', 'nm', 'µm'].includes(name)) return `square ${base}`;
  if (p === 3 && ['m', 'km', 'cm', 'mm', 'nm', 'µm'].includes(name)) return `cubic ${base}`;
  return `${base} ${p === 2 ? 'squared' : p === 3 ? 'cubed' : `to the ${p}`}`;
}

/**
 * A unit expression such as "kJ/mol", "m/s^2" or "J/(mol·K)", or null when it is not one.
 * @param {string} text
 * @param {boolean} plural
 */
export function unitPhrase(text, plural = true) {
  const s = plainPowers(text).replace(/\\(?:,|;|:|!| |cdot|times)|~|·|×|\*/g, ' ').replace(/\s*\/\s*/g, '/').trim();
  if (!s) return null;
  const parts = s.replace(/\(/g, ' ( ').replace(/\)/g, ' ) ').split('/');
  /** @type {{ name: string, power: number }[]} */
  const top = [];
  const bottom = [];
  for (const [i, part] of parts.entries()) {
    const list = i === 0 ? top : bottom;
    for (const token of part.replace(/[()]/g, ' ').trim().split(/\s+/)) {
      if (!token) continue;
      const u = symbol(token);
      if (!u) return null;
      if (u.power < 0) bottom.push(u);
      else list.push(u);
    }
  }
  if (!top.length && !bottom.length) return null;
  if (top.length > 4 || bottom.length > 3) return null;
  const head = top.map((u, i) => words(u, plural && i === top.length - 1)).join(' ');
  return [head, bottom.length ? `per ${bottom.map((u) => words(u, false)).join(' ')}` : ''].filter(Boolean).join(' ');
}

const UNIT_KEYS = Object.keys(WORDS).sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const POWER = '(?:\\^\\{?-?\\d+\\}?|[⁰¹²³⁴⁻]+)?';
const TOKEN = `(?:${UNIT_KEYS})${POWER}`;
const UNIT = `${TOKEN}(?:(?:\\s*[/·×]\\s*|\\s)\\(?${TOKEN}\\)?)*`;
/** Nouns a measurement stands in front of: "500 nm light" is "500 nanometer light". */
const NOUNS = /^\s+(?:light|photons?|gamma|X-rays?|waves?|lasers?|marks?|limits?|beams?|electrons?|protons?|ions?|solutions?|gaps?|sources?|barriers?|wells?|samples?|blocks?|mass(?:es)?|bridges?|potentials?|radiation|lines?|steps?|slits?|buffers?|springs?|rope|wire|rod|tank|window|band|peak|level|stock|capacitor|resistor|battery)\b/;
const IN_PROSE = new RegExp(`(\\d(?:[\\d,]*\\d)?(?:\\.\\d+)?)([\\u00A0 ]?)(${UNIT})(?![\\p{L}\\p{N}])`, 'gu');

/** The unit a column or an axis is measured in: "Damping (kg/s)" is "Damping in kilograms per second". */
const IN_BRACKETS = new RegExp(`(?<=\\p{L}) \\((?!(?:bar|u|ps)\\))(${UNIT})\\)(?=(.?))`, 'gu');

/** Units written after numbers in prose, read in words. */
export function unitsInText(text) {
  text = text.replace(IN_BRACKETS, (whole, unit, after) => {
    // A lone letter is a unit only at the end of a label: "Time (s)".
    if (unit.length === 1 && (after || !PROSE_SINGLES.has(unit))) return whole;
    const words = unitPhrase(unit);
    return words ? ` in ${words}` : whole;
  });
  return text.replace(IN_PROSE, (whole, number, space, unit, offset) => {
    // Without a space, "3m" could be a label; only multi-letter units are read that way.
    if (!space && !/[A-Za-zµ]{2,}|\//.test(unit)) return whole;
    const single = /^[A-Za-z]$/.test(unit);
    if (single && !PROSE_SINGLES.has(unit)) return whole;
    const plural = Number(number.replace(/,/g, '')) !== 1 && !NOUNS.test(text.slice(offset + whole.length));
    const words = unitPhrase(unit, plural);
    return words ? `${number} ${words}` : whole;
  });
}

/**
 * Units in TeX: `\mathrm{...}` straight after a number, read in words inside \text. The number's
 * last character may be a digit or the closing brace of an exponent.
 */
export function unitsInTex(tex) {
  return tex.replace(/([\d}])((?:\s|\\[ ,;:!]|~|\{\}|\\(?:,|;|:|!| ))*)\\(?:mathrm|text|rm)\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g, (whole, number, gap, unit, offset) => {
    // The number must not be the digits of a subscript ("H_2") or the close of a subscript's brace.
    if (number === '}') {
      const open = matchOpen(tex, offset);
      if (open < 0 || !/[\^]$/.test(tex.slice(0, open))) return whole;
    } else {
      const run = /(\d+(?:\.\d+)?)$/.exec(tex.slice(0, offset + 1))?.[0] ?? number;
      if (/[_]$/.test(tex.slice(0, offset + 1 - run.length))) return whole;
    }
    // "1 eV" is one electron volt; "21 eV" and "0.1 eV" are not.
    const words = unitPhrase(unit, !(number === '1' && !/[\d.,]$/.test(tex.slice(0, offset))));
    return words && /[A-Za-z]/.test(unit) ? `${number}${gap}\\text{ ${words} }` : whole;
  });
}

/** Index of the brace that the one at `at` closes, or -1. */
function matchOpen(tex, at) {
  let depth = 0;
  for (let i = at; i >= 0; i--) {
    if (tex[i] === '}') depth++;
    else if (tex[i] === '{' && --depth === 0) return i;
  }
  return -1;
}

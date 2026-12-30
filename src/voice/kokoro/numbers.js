// @ts-check
/** Numbers as words: "24" to "twenty four", "2nd" to "second", "1998" to "nineteen ninety eight". */

const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = '. . twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const GROUPS = ['', 'thousand', 'million', 'billion', 'trillion', 'quadrillion', 'quintillion'];
const ORDINAL = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };

function below1000(n) {
  const out = [];
  if (n >= 100) {
    out.push(ONES[Math.floor(n / 100)], 'hundred');
    n %= 100;
  }
  if (n >= 20) {
    out.push(TENS[Math.floor(n / 10)]);
    n %= 10;
    if (n) out.push(ONES[n]);
  } else if (n || !out.length) out.push(ONES[n]);
  return out;
}

/** @param {string} digits Digits only. */
export function cardinal(digits) {
  digits = digits.replace(/^0+(?=\d)/, '');
  if (digits.length > GROUPS.length * 3) return [...digits].map((d) => ONES[Number(d)]).join(' ');
  if (digits === '0') return 'zero';
  const out = [];
  for (let end = digits.length, g = 0; end > 0; end -= 3, g++) {
    const n = Number(digits.slice(Math.max(0, end - 3), end));
    if (n) out.unshift(...below1000(n), ...(GROUPS[g] ? [GROUPS[g]] : []));
  }
  return out.join(' ');
}

/** @param {string} digits */
export function ordinal(digits) {
  const words = cardinal(digits).split(' ');
  const last = words.pop() ?? '';
  return [...words, ORDINAL[last] ?? (last.endsWith('y') ? last.slice(0, -1) + 'ieth' : last.endsWith('t') ? last + 'h' : last + 'th')].join(' ');
}

/** Four digits standing alone are most often a year. @param {string} digits */
export function year(digits) {
  const n = Number(digits);
  const [high, low] = [Math.floor(n / 100), n % 100];
  if (n < 1000 || high % 10 === 0 && low < 10) return cardinal(digits);
  if (!low) return `${cardinal(String(high))} hundred`;
  return `${cardinal(String(high))} ${low < 10 ? `oh ${ONES[low]}` : cardinal(String(low))}`;
}

/** Any number as written: "-1,204.05", "3.14", "1998", "2nd", "80s". Null when it is not one. @param {string} text */
export function numberWords(text) {
  const m = /^([-−+]?)(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d+))?(st|nd|rd|th|s)?$/i.exec(text);
  if (!m || (!m[2] && !m[3])) return null;
  const whole = (m[2] ?? '').replaceAll(',', '');
  const sign = m[1] === '-' || m[1] === '−' ? 'minus ' : m[1] === '+' ? 'plus ' : '';
  const suffix = (m[4] ?? '').toLowerCase();
  if (m[3] !== undefined) return `${sign}${whole ? cardinal(whole) : 'zero'} point ${[...m[3]].map((d) => ONES[Number(d)]).join(' ')}`;
  if (suffix && suffix !== 's') return sign + ordinal(whole);
  const words = whole.length === 4 && !m[2].includes(',') && !sign ? year(whole) : cardinal(whole);
  if (suffix === 's') return sign + words.replace(/y$/, 'ie').replace(/(x)$/, '$1e') + 's';
  return sign + words;
}

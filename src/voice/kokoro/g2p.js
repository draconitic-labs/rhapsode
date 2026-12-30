// @ts-check
/**
 * English text to the phonemes Kokoro was trained on, in plain JavaScript.
 *
 * The dictionaries, the notation and the rules for -s, -ed, -ing, stress and "the" before a vowel
 * come from misaki (hexgrad, Apache-2.0). A word they do not hold is spelled out by a small
 * recurrent network from g2p_en (Kyubyong Park, Apache-2.0), `guess.js`. Nothing here is GPL and
 * nothing needs Python, so the same file speaks in a browser and in Node.
 */
import { numberWords } from './numbers.js';

const PRIMARY = 'ˈ';
const SECONDARY = 'ˌ';
const VOWELS = new Set('AIOQWYaiuæɑɒɔəɛɜɪʊʌᵻ');
const CONSONANTS = new Set('bdfhjklmnpstvwzðŋɡɹɾʃʒʤʧθ');
const TAUS = new Set('AIOWYiuæɑəɛɪɹʊʌ');
const SYMBOLS = { '%': 'percent', '&': 'and', '+': 'plus', '@': 'at', '=': 'equals', '/': 'slash', '°': 'degrees', '×': 'times', '#': 'number', '<': 'less than', '>': 'greater than', '~': 'about' };
/** Words of the trade the dictionaries miss or spell out, in the same notation. */
const TRADE = { README: 'ɹˈid mˌi', JSON: 'ʤˈAsˌɑn', YAML: 'jˈæmᵊl', TOML: 'tˈɑmᵊl', LaTeX: 'lˈAtɛk', GIF: 'ɡˈɪf', JPEG: 'ʤˈApˌɛɡ', PNG: 'pˌiˌɛnʤˈi', wasm: 'wˈɑzəm', WASM: 'wˈɑzəm', async: 'ˈAsˌɪŋk', regex: 'ɹˈɛʤˌɛks', config: 'kˈɑnfˌɪɡ', repo: 'ɹˈipO', repos: 'ɹˈipOz', GUI: 'ɡˈui', CLI: 'sˌiˌɛlˈI', nginx: 'ˈɛnʤən ˈɛks', Linux: 'lˈɪnəks', Ubuntu: 'ʊbˈʊntu', PyPI: 'pˈI pˌi ˌI', npm: 'ˌɛnpˌiˈɛm', kubectl: 'kjˈub kəntɹˈOl', SQLite: 'ˈɛskjuˌɛl lˌIt', stdin: 'stˈændəɹd ˈɪn', stdout: 'stˈændəɹd ˈWt', sudo: 'sˈudu', Euler: 'ˈYləɹ', Wronskian: 'ɹˈɑnskiən', Lipschitz: 'lˈɪpʃˌɪts', Erdős: 'ˈɛɹdˌɔʃ', Wien: 'vˈin', Fourier: 'fˈʊɹiˌA', Fibonacci: 'fˌɪbənˈɑʧi', Poincaré: 'pwˌæŋkɑɹˈA', Navier: 'nævjˈA', Cauchy: 'kOʃˈi', Noether: 'nˈɜɹtəɹ', Gödel: 'ɡˈɜɹdəl', Laplace: 'ləplˈɑs', Lebesgue: 'ləbˈɛɡ', Galois: 'ɡælwˈɑ', Lagrange: 'ləɡɹˈAnʤ', Legendre: 'ləʒˈɑndɹə', Huygens: 'hˈIɡənz', Banach: 'bˈɑnək', de: 'də', Broglie: 'bɹˈY', Rhapsode: 'ɹˈæpsˌOd', arXiv: 'ˈɑɹkˌIv' };
/** Ways an English word may begin. Anything else at the front of a small word is initials. */
const ONSET = /^(?:[aeiouy]|(?:[bcdfghjklmnpqrstvwxyz]|[bcfgkps]l|[bcdfgkptw]r|[cgkpswtr]h|sch|s[ckmnpqtw]|s[cpt]r|spl|shr|thr|chr|phr|phl|qu|[dt]w|kn|gn|ps|wr|wh|mc|ts|pn)[aeiouy'])/;
const CURRENCY = { $: ['dollar', 'cent'], '£': ['pound', 'penny'], '€': ['euro', 'cent'] };

const has = (ps, mark) => ps.includes(mark);
const vocal = (ps) => [...ps].some((c) => VOWELS.has(c));

/** Puts a stress mark directly before the vowel it belongs to. */
function restress(mark, ps) {
  const at = [...ps].findIndex((c) => VOWELS.has(c));
  return at < 0 ? ps : ps.slice(0, at) + mark + ps.slice(at);
}

/** @param {string} ps @param {number | null} stress */
function applyStress(ps, stress) {
  if (stress === null || !ps) return ps;
  const [first, second] = [has(ps, PRIMARY), has(ps, SECONDARY)];
  if (stress < -1) return ps.replaceAll(PRIMARY, '').replaceAll(SECONDARY, '');
  if (stress === -1 || ((stress === 0 || stress === -0.5) && first)) return ps.replaceAll(SECONDARY, '').replaceAll(PRIMARY, SECONDARY);
  if (stress >= 0 && stress <= 1 && !first && !second) return vocal(ps) ? restress(SECONDARY, ps) : ps;
  if (stress >= 1 && !first && second) return ps.replace(SECONDARY, PRIMARY);
  if (stress > 1 && !first && !second) return vocal(ps) ? restress(PRIMARY, ps) : ps;
  return ps;
}

// ───────────────────────────── Which of two readings ─────────────────────────────

const set = (words) => new Set(words.split(' '));
const DETERMINER = set('a an the this that these those my your his her its our their no every each some any another which whose one two three four five');
const MODAL = set("to will would can could shall should may might must do does did don't doesn't didn't won't can't cannot couldn't wouldn't shouldn't let let's please not never always often then and i you we they who");
const BE_HAVE = set("is are was were be been being am has have had having it's he's she's that's isn't aren't wasn't weren't hasn't haven't hadn't i've we've you've they've get gets got");
const PREPOSITION = set('of in on at by for with from into onto over under between through during without within against about after before near');
const PAST_HINT = set('yesterday ago last once already earlier previously had was were');

const ADJECTIVE = /^(live|close|separate|perfect|present|content|minute|absent|elaborate|deliberate|moderate|appropriate|alternate|duplicate|approximate|intimate)$/;

/**
 * A part of speech for a word with more than one reading, from the words around it. It only has
 * to be right about the few hundred spellings that sound different as a noun, a verb, an
 * adjective or a past tense.
 */
function guessTag(word, i, words) {
  const prev = (words[i - 1] ?? '').toLowerCase();
  const prev2 = (words[i - 2] ?? '').toLowerCase();
  const next = (words[i + 1] ?? '').toLowerCase();
  const lower = word.toLowerCase();
  if (lower === 'that') return BE_HAVE.has(next) || !next ? 'DT' : '';
  if (lower === 'lives') return DETERMINER.has(prev) || PREPOSITION.has(prev) ? 'NN' : 'VB';
  if (BE_HAVE.has(prev) || (BE_HAVE.has(prev2) && /ly$/.test(prev))) return ADJECTIVE.test(lower) ? 'JJ' : 'VBN';
  if (/^(will|would|can|could|shall|should|may|might|must|do|does|did)$/.test(prev2) && MODAL.has(prev)) return 'VB';
  if (prev === 'to' || (MODAL.has(prev) && prev !== 'and' && prev !== 'then')) {
    if (/^(i|you|we|they)$/.test(prev) && lower === 'read' && words.some((w) => PAST_HINT.has(w.toLowerCase()))) return 'VBD';
    return 'VB';
  }
  if (DETERMINER.has(prev)) return ADJECTIVE.test(lower) && !/^(present|content|minute)$/.test(lower) && /^[a-z]+$/.test(next) && !PREPOSITION.has(next) && !BE_HAVE.has(next) && !MODAL.has(next) ? 'JJ' : 'NN';
  if (PREPOSITION.has(prev)) return 'NN';
  if (DETERMINER.has(next) && i > 0) return /^[A-Z]/.test(words[i - 1] ?? '') && lower === 'read' ? 'VBD' : 'VB';
  if (i === 0 && (DETERMINER.has(next) || PREPOSITION.has(next))) return 'VB';
  return '';
}

const PARENT = (tag) => (tag.startsWith('VB') ? 'VERB' : tag.startsWith('NN') ? 'NOUN' : tag.startsWith('RB') ? 'ADV' : tag.startsWith('JJ') ? 'ADJ' : tag);

// ───────────────────────────── The reader ─────────────────────────────


/**
 * @param {{ gold: Record<string, any>, silver: Record<string, any>, british?: boolean, guess?: (word: string) => string }} data
 * @returns {(text: string) => string}
 */
export function makeG2p({ gold, silver, british = false, guess }) {
  const own = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined);
  /** The dictionaries hold "word" or "Word"; either answers for the other. */
  const find = (table, word) => {
    const hit = own(table, word);
    if (hit !== undefined || word.length < 2) return hit;
    const lower = word.toLowerCase();
    const cap = word[0].toUpperCase() + lower.slice(1);
    return word === cap ? own(table, lower) : word === lower ? own(table, cap) : undefined;
  };
  const known = (word) => find(gold, word) !== undefined || find(silver, word) !== undefined;

  /** Letters by their names: "GPU", "u.s.". */
  const spell = (word) => {
    const names = [...word].filter((c) => /\p{L}/u.test(c)).map((c) => own(gold, c.toUpperCase()));
    if (!names.length || names.some((n) => typeof n !== 'string')) return null;
    const ps = applyStress(names.join(''), 0);
    const at = ps.lastIndexOf(SECONDARY);
    return at < 0 ? ps : ps.slice(0, at) + PRIMARY + ps.slice(at + 1);
  };

  const lookup = (word, tag, stress, vowelNext) => {
    let ps = find(gold, word) ?? find(silver, word);
    if (ps && typeof ps === 'object') ps = (vowelNext === null && ps.None) || ps[tag] || ps[PARENT(tag)] || ps.DEFAULT;
    return typeof ps === 'string' ? applyStress(ps, stress) : null;
  };

  const plural = (ps) => (!ps ? null : 'ptkfθ'.includes(ps.at(-1) ?? '') ? ps + 's' : 'szʃʒʧʤ'.includes(ps.at(-1) ?? '') ? ps + (british ? 'ɪz' : 'ᵻz') : ps + 'z');
  const past = (ps) => {
    if (!ps) return null;
    const last = ps.at(-1) ?? '';
    if ('pkfθʃsʧ'.includes(last)) return ps + 't';
    if (last === 'd') return ps + (british ? 'ɪd' : 'ᵻd');
    if (last !== 't') return ps + 'd';
    if (british || ps.length < 2) return ps + 'ɪd';
    return TAUS.has(ps.at(-2) ?? '') ? ps.slice(0, -1) + 'ɾᵻd' : ps + 'ᵻd';
  };
  const present = (ps) => (!ps || (british && 'əː'.includes(ps.at(-1) ?? '')) ? null : !british && ps.at(-1) === 't' && TAUS.has(ps.at(-2) ?? '') ? ps.slice(0, -1) + 'ɾɪŋ' : ps + 'ɪŋ');

  /** A word the dictionaries hold only without its ending. */
  const inflected = (word, tag, stress, vowelNext) => {
    const stem = (...forms) => {
      for (const f of forms) if (f.length > 1 && known(f)) return lookup(f, tag, stress, vowelNext);
      return null;
    };
    if (/s$/.test(word) && word.length > 2) {
      const hit = stem(...(word.endsWith('ss') ? [] : [word.slice(0, -1)]), ...(/['’]s$/.test(word) || (word.length > 4 && /es$/.test(word) && !/ies$/.test(word)) ? [word.slice(0, -2)] : []), ...(word.length > 4 && /ies$/.test(word) ? [word.slice(0, -3) + 'y'] : []));
      if (hit) return plural(hit);
    }
    if (/d$/.test(word) && word.length > 3) {
      const hit = stem(...(word.endsWith('dd') ? [] : [word.slice(0, -1)]), ...(word.length > 4 && /[^e]ed$/.test(word) ? [word.slice(0, -2)] : []), ...(/([bcdgklmnprstvxz])\1ed$/.test(word) ? [word.slice(0, -3)] : []));
      if (hit) return past(hit);
    }
    if (/ing$/.test(word) && word.length > 4) {
      const hit = stem(...(word.length > 5 ? [word.slice(0, -3)] : []), word.slice(0, -3) + 'e', ...(/([bcdgklmnprstvxz])\1ing$|cking$/.test(word) ? [word.slice(0, -4)] : []));
      if (hit) return present(hit);
    }
    return null;
  };

  /** A word whole, or null. @param {boolean | null} vowelNext Whether the next sound is a vowel; null before a pause. */
  const say = (word, i, words, vowelNext) => {
    const lower = word.toLowerCase();
    const upper = word === word.toUpperCase() && word !== lower;
    const next = (words[i + 1] ?? '').toLowerCase();
    const trade = own(TRADE, word) ?? own(TRADE, lower);
    if (trade) return trade;
    const whose = /['’]s$/.test(word) ? own(TRADE, word.slice(0, -2)) : undefined;
    if (whose) return plural(whose);
    if (lower === 'the') return vowelNext ? 'ði' : 'ðə';
    if (word === 'a') return 'ɐ';
    if (word === 'A') return i === 0 && next ? 'ɐ' : 'ˈA';
    if (lower === 'an' && !upper) return 'ɐn';
    if (word === 'I') return `${SECONDARY}I`;
    if (lower === 'to' && !upper) return vowelNext === null ? lookup('to', '', null, null) : vowelNext ? 'tʊ' : 'tə';
    if (lower === 'in' && !upper) return vowelNext === null ? `${PRIMARY}ɪn` : 'ɪn';
    if (lower === 'am' && !upper) return vowelNext === null ? lookup('am', '', null, null) : 'ɐm';
    if (lower === 'vs') return lookup('versus', '', null, null);
    if (lower === 'used') return lookup('used', next === 'to' && !BE_HAVE.has((words[i - 1] ?? '').toLowerCase()) ? 'VBD' : 'DEFAULT', null, vowelNext);
    const stress = word === lower ? null : upper ? 2 : 0.5;
    const tag = guessTag(word, i, words);
    if (upper && word.length > 1) {
      // Capitals are a word when the dictionary has it so written, and letters when it is short.
      if (own(gold, word) !== undefined) {
        const ps = own(gold, word);
        const read = typeof ps === 'object' ? ps.NOUN ?? (Object.hasOwn(ps, 'NOUN') ? null : ps.DEFAULT) : ps;
        return read ?? spell(word);
      }
      const plain = lookup(lower, tag, stress, vowelNext);
      return plain && (word.length > 3 || words.filter((w) => /\p{L}{2}/u.test(w)).every((w) => w === w.toUpperCase())) ? plain : word.length <= 5 || !plain ? spell(word) : plain;
    }
    if (/^\p{Lu}+s$/u.test(word) && word.length > 2) return plural(spell(word.slice(0, -1)));
    if (word.length === 1) return typeof own(gold, word.toUpperCase()) === 'string' ? own(gold, word.toUpperCase()) : null;
    return lookup(word, tag, stress, vowelNext) ?? (word !== lower ? lookup(lower, tag, stress, vowelNext) : null) ?? inflected(word, tag, stress, vowelNext) ?? (word !== lower ? inflected(lower, tag, stress, vowelNext) : null)
      ?? (/['’]$/.test(word) ? say(word.slice(0, -1), i, words, vowelNext) : null);
  };

  /** A word that is not known whole: cut where its case changes, into two known words, or guessed. */
  const build = (word, i, words, vowelNext) => {
    const plain = word.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');
    if (plain !== word) return say(plain, i, words, vowelNext) ?? build(plain, i, words, vowelNext);
    const humps = word.match(/\p{Lu}+(?!\p{Ll})|\p{Lu}?\p{Ll}+(?:['’]\p{Ll}+)?/gu) ?? [];
    if (humps.length > 1 && humps.join('') === word) return humps.map((h) => say(h, 1, ['x', h], false) ?? build(h, 1, ['x', h], false)).filter(Boolean).join(' ');
    const lower = word.toLowerCase();
    if (/^[a-z]+$/.test(lower) && lower.length < 7 && (!/[aeiouy]/.test(lower) || !ONSET.test(lower))) return spell(word);
    if (/^[a-z]+$/.test(lower) && lower.length > 6) {
      // "lighthouse", "datacenter": two words set solid. The longest first half wins.
      for (let k = lower.length - 3; k >= 3; k--) {
        const [a, b] = [lower.slice(0, k), lower.slice(k)];
        if (own(gold, a) !== undefined && own(gold, b) !== undefined && b.length > 3) {
          const [x, y] = [lookup(a, '', null, false), lookup(b, '', null, vowelNext)];
          if (x && y && has(x, PRIMARY)) return x + applyStress(y, -0.5);
        }
      }
    }
    return (/^[a-z']+$/.test(lower) && guess?.(lower)) || spell(word);
  };

  return (text) => {
    text = text.normalize('NFKC').replace(/[‘’]/g, "'").replace(/\u00ad/g, '');
    // A hyphen or a slash inside a compound is a join, not a sound.
    text = text.replace(/(?<=[\p{L}\d])[-‑_](?=[\p{L}\d])/gu, ' ').replace(/(?<=\p{L})\/(?=\p{L})/gu, ' ');
    // Money is said with its unit after it.
    text = text.replace(/([$£€])\s?(\d[\d,]*)(?:\.(\d\d))?(?!\d)(\s(?:thousand|million|billion|trillion))?/g, (_, c, whole, cents, scale) => {
      const [unit, small] = CURRENCY[c];
      const one = whole === '1' && !scale;
      return `${whole.length === 4 && !whole.includes(',') ? whole[0] + ',' + whole.slice(1) : whole}${scale ?? ''} ${one ? unit : unit + 's'}${cents && cents !== '00' ? ` and ${Number(cents)} ${Number(cents) === 1 ? small : small === 'penny' ? 'pence' : small + 's'}` : ''}`;
    });
    // A version ("0.2.4") is read number by number; a letter against a digit is two things ("H2").
    text = text.replace(/\d+(?:\.\d+){2,}/g, (v) => v.split('.').join(' point '));
    text = text.replace(/(?<=\p{L})(?=\d)|(?<=\d)(?!(?:st|nd|rd|th|s)\b)(?=\p{L})/gu, ' ');

    /** @type {{ kind: 'space' | 'stop' | 'word', text: string }[]} */
    const pieces = [];
    for (const [t] of text.matchAll(/\s+|[-−+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:st|nd|rd|th|s)?(?![\p{L}\d])|[-−]?\.\d+|[\p{L}\p{M}]+(?:'\p{L}+)*'?|[\s\S]/gu)) {
      if (/^\s+$/.test(t)) pieces.push({ kind: 'space', text: ' ' });
      else if (/^[;:,.!?—…"“”]$/.test(t)) pieces.push({ kind: 'stop', text: t });
      else if (/^[-–]$/.test(t)) pieces.push({ kind: 'stop', text: '—' });
      else if (/^[([{]$/.test(t)) pieces.push({ kind: 'stop', text: '(' });
      else if (/^[)\]}]$/.test(t)) pieces.push({ kind: 'stop', text: ')' });
      else {
        const words = numberWords(t) ?? SYMBOLS[t];
        if (words) words.split(' ').forEach((w, k) => pieces.push(...(k ? [{ kind: /** @type {'space'} */ ('space'), text: ' ' }] : []), { kind: 'word', text: w }));
        else if (/[\p{L}]/u.test(t)) pieces.push({ kind: 'word', text: t });
      }
    }

    // Backwards, because "the" and "to" depend on the sound that follows them.
    const words = pieces.filter((p) => p.kind === 'word').map((p) => p.text);
    let index = words.length;
    /** @type {boolean | null} */
    let vowelNext = null;
    const out = [];
    for (let k = pieces.length - 1; k >= 0; k--) {
      const p = pieces[k];
      if (p.kind === 'space') out.push(' ');
      else if (p.kind === 'stop') {
        out.push(p.text);
        if (!'"“”()'.includes(p.text)) vowelNext = null;
      } else {
        index--;
        const ps = say(p.text, index, words, vowelNext) ?? build(p.text, index, words, vowelNext) ?? '';
        out.push(ps);
        const first = [...ps].find((c) => VOWELS.has(c) || CONSONANTS.has(c));
        if (first) vowelNext = VOWELS.has(first);
      }
    }
    return out.reverse().join('').replace(/ʔ/g, 't').replace(/ɾ/g, 'T').replace(/ +/g, ' ').replace(/ (?=[;:,.!?…)])/g, '').trim();
  };
}

// @ts-check
/**
 * What brackets, bars and long terms mean, put into words before the general engine reads the rest.
 *
 * A listener cannot see a bracket. Read plainly, (p₀ − p)² and p₀ − p² sound the same. This pass
 * takes TeX apart just far enough to know where a group begins and ends, and adds the words a
 * lecturer uses for it: "the quantity p naught minus p, squared"; "f of t and y"; "e to the lambda
 * t, times cosine mu t".
 *
 * It adds words as \text{...} and leaves everything else as it was. Two made-up words stand for
 * punctuation, because the engine would name a real comma; `punctuation` turns them back.
 */

const PAUSE = 'zpause';
const STOP = 'zstop';
const say = (words) => `\\text{ ${words} }`;

/** The made-up words back to punctuation, tidied. */
export function punctuation(speech) {
  return speech
    .replace(/\s*\bzpause\b/g, ',')
    .replace(/\s*\bzstop\b/g, ';')
    .replace(/(?:\s*[,;])+(\s*;)(?:\s*[,;])*/g, ';')
    .replace(/(?:\s*,){2,}/g, ',')
    .replace(/\b(of|to|the|times|over|equals|plus|minus|and|quantity),/g, '$1')
    .replace(/^[\s,;]+|[\s,;]+$/g, '')
    .replace(/\bthe the\b/g, 'the')
    .replace(/\btimes times\b/g, 'times')
    .replace(/\bplus plus\b/g, 'plus, plus')
    .replace(/\s{2,}/g, ' ');
}

/**
 * @typedef {Object} Node
 * @property {'char'|'cmd'|'group'|'paren'|'bars'|'set'|'raw'} k
 * @property {string} v                 Character, command name without its backslash, or raw TeX.
 * @property {Node[]} [body]            Contents of a group, bracket or pair of bars.
 * @property {Node[]} [args]            Arguments of a command.
 * @property {{ t: string, body: Node[] }[]} scripts  Subscripts, superscripts and primes, in order.
 */

/** Commands by how many arguments they take. */
const ARGS = {
  frac: 2, dfrac: 2, tfrac: 2, cfrac: 2, binom: 2, sqrt: 1, vec: 1, bar: 1, hat: 1, dot: 1, ddot: 1, tilde: 1, overline: 1,
  underline: 1, mathbf: 1, mathcal: 1, mathbb: 1, mathscr: 1, mathit: 1, boldsymbol: 1, widehat: 1, widetilde: 1,
};
/** Commands whose argument is words or a name and is never taken apart. */
const VERBATIM = new Set(['text', 'mathrm', 'operatorname', 'textbf', 'textit', 'ce', 'mathsf', 'mathtt']);
/** Commands that take limits, whose raised part is not a power. */
const LIMITED = new Set(['int', 'iint', 'iiint', 'oint', 'sum', 'prod', 'lim', 'bigcup', 'bigcap', 'max', 'min', 'sup', 'inf']);
const RELATIONS = new Set(['=', '<', '>', 'le', 'leq', 'ge', 'geq', 'ne', 'neq', 'approx', 'equiv', 'sim', 'simeq', 'propto', 'll', 'gg',
  'to', 'rightarrow', 'longrightarrow', 'Rightarrow', 'implies', 'iff', 'Longrightarrow', 'Leftrightarrow', 'in', 'mapsto', 'rightleftharpoons', 'lt', 'gt', 'leqslant', 'geqslant']);
const SIGNS = new Set(['+', '-', 'pm', 'mp']);
const TIMES = new Set(['cdot', 'times', 'div', '/', '*', 'circ', 'wedge']);
const FUNCTIONS = {
  sin: 'sine', cos: 'cosine', tan: 'tangent', sec: 'secant', csc: 'cosecant', cot: 'cotangent', sinh: 'hyperbolic sine', cosh: 'hyperbolic cosine',
  tanh: 'hyperbolic tangent', arctan: 'arc tangent', arcsin: 'arc sine', arccos: 'arc cosine', ln: 'natural log', log: 'log', exp: 'exponential',
};
/** Letters that name a function whenever a bracket follows, unless the bracket holds the letter itself: y(1 − y). */
const ALWAYS = new Set(['f', 'g', 'h', 'F', 'G', 'H', 'y', 'u', 'W', 'phi', 'varphi', 'psi', 'Phi', 'Psi']);
/** Letters that name a function of time: x(t + s). */
const OF_TIME = new Set(['x', 'v', 'r', 'a', 'z', 'E', 'I', 'N', 'P', 'Q', 'T', 'V', 'X', 'Y', 'U', 'R', 'B']);

const isSpace = (c) => c === ' ' || c === '\n' || c === '\t' || c === '~';

/** Reads TeX into nodes. Anything unusual comes through as a character. */
function parse(tex) {
  let i = 0;

  /** @returns {Node[]} */
  function sequence(until) {
    /** @type {Node[]} */
    const out = [];
    while (i < tex.length) {
      if (isSpace(tex[i])) { i++; continue; }
      if (/^\\[,;:! ]/.test(tex.slice(i, i + 2))) { i += 2; continue; } // a space, however wide
      if (until && tex.startsWith(until, i)) break;
      const c = tex[i];
      if ((until === ']' && c === ')') || (until === ')' && c === ']')) throw new Error('mismatch');
      if (c === '}') { if (until !== '}') throw new Error('unbalanced'); break; }
      if (c === '_' || c === '^') {
        i++;
        while (isSpace(tex[i])) i++;
        const body = one();
        const script = { t: c, body: body ? (body.k === 'group' ? body.body ?? [] : [body]) : [] };
        if (out.length) out[out.length - 1].scripts.push(script);
        else out.push({ k: 'raw', v: '{}', scripts: [script] });
        continue;
      }
      if (c === "'") {
        i++;
        if (out.length) out[out.length - 1].scripts.push({ t: "'", body: [] });
        continue;
      }
      // A number is one thing, however many digits it has.
      const number = /^\d+(?:[.,]\d+)*/.exec(tex.slice(i))?.[0];
      if (number && !(number.includes(',') && until === ')')) {
        i += number.length;
        out.push({ k: 'char', v: number, scripts: [] });
        continue;
      }
      const node = one();
      if (node) out.push(node);
    }
    return out;
  }

  /** @returns {Node | null} */
  function one() {
    const c = tex[i];
    if (c === undefined) return null;
    if (c === '{') {
      i++;
      const body = sequence('}');
      if (tex[i] !== '}') throw new Error('unbalanced');
      i++;
      return { k: 'group', v: '', body, scripts: [] };
    }
    if (c === '\\') {
      const name = /^\\([A-Za-z]+\*?|.)/s.exec(tex.slice(i))?.[1] ?? '';
      const start = i;
      i += 1 + name.length;
      if (name === 'begin') {
        const env = /^\{([^{}]*)\}/.exec(tex.slice(i))?.[1] ?? '';
        const end = tex.indexOf(`\\end{${env}}`, i);
        if (end === -1) throw new Error('unbalanced');
        i = end + `\\end{${env}}`.length;
        return { k: 'raw', v: tex.slice(start, i), scripts: [] };
      }
      if (VERBATIM.has(name)) {
        while (isSpace(tex[i])) i++;
        const from = i;
        if (tex[i] === '{') {
          let depth = 0;
          do {
            if (tex[i] === '{') depth++;
            else if (tex[i] === '}') depth--;
            i++;
          } while (depth > 0 && i < tex.length);
        } else i++;
        return { k: 'raw', v: `\\${name}${tex.slice(from, i)}`, scripts: [] };
      }
      /** @type {Node} */
      const node = { k: 'cmd', v: name, scripts: [] };
      if (name === '{') {
        // A set. Braces that do not close are left to the engine.
        const from = i;
        try {
          const body = sequence('\\}');
          if (!tex.startsWith('\\}', i)) throw new Error('open');
          i += 2;
          return { k: 'set', v: '{', body, scripts: [] };
        } catch {
          i = from;
          return node;
        }
      }
      const count = ARGS[name] ?? 0;
      if (count) {
        node.args = [];
        while (isSpace(tex[i])) i++;
        if (name === 'sqrt' && tex[i] === '[') {
          const end = tex.indexOf(']', i);
          node.v = `sqrt${tex.slice(i, end + 1)}`;
          i = end + 1;
        }
        for (let n = 0; n < count; n++) {
          while (isSpace(tex[i])) i++;
          const arg = one();
          if (!arg) throw new Error('argument');
          node.args.push(arg);
        }
      }
      return node;
    }
    if (c === '(' || c === '[') {
      const start = i;
      const end = c === '(' ? ')' : ']';
      i++;
      try {
        const body = sequence(end);
        if (tex[i] !== end) throw new Error('open');
        i++;
        return { k: 'paren', v: c, body, scripts: [] };
      } catch {
        // An interval open at one end: [a, b) or (a, b].
        try {
          i = start + 1;
          const other = c === '(' ? ']' : ')';
          const body = sequence(other);
          if (tex[i] !== other || body.filter(isComma).length !== 1) throw new Error('open');
          i++;
          return { k: 'paren', v: c + other, body, scripts: [] };
        } catch {
          i = start + 1;
          return { k: 'char', v: c, scripts: [] };
        }
      }
    }
    if (c === '|') {
      const start = i;
      i++;
      try {
        const body = sequence('|');
        if (tex[i] !== '|' || !body.length) throw new Error('open');
        i++;
        return { k: 'bars', v: '|', body, scripts: [] };
      } catch {
        i = start + 1;
        return { k: 'char', v: '|', scripts: [] };
      }
    }
    i++;
    return { k: 'char', v: c, scripts: [] };
  }

  return sequence('');
}

const isSign = (n) => !!n && (n.k === 'char' || n.k === 'cmd') && SIGNS.has(n.v) && !n.args;
const isRelation = (n) => !!n && (n.k === 'char' || n.k === 'cmd') && RELATIONS.has(n.v);
const isTimes = (n) => !!n && (n.k === 'char' || n.k === 'cmd') && TIMES.has(n.v);
const isComma = (n) => !!n && n.k === 'char' && (n.v === ',' || n.v === ';');
const isWords = (n) => !!n && n.k === 'raw' && n.v.startsWith('\\text');
const isOperator = (n) => isSign(n) || isRelation(n) || isTimes(n) || isComma(n);
/** Something a factor can stand next to. */
const isAtom = (n) => !!n && !isOperator(n) && !isWords(n) && !(n.k === 'char' && /[.:!?&|]/.test(n.v)) && !(n.k === 'cmd' && /^(?:mid|forall|exists|infty|quad|qquad|ldots|dots|cdots|colon)$/.test(n.v));
const isFunction = (n) => !!n && n.k === 'cmd' && n.v in FUNCTIONS;
const isLetter = (n) => !!n && ((n.k === 'char' && /[A-Za-z]/.test(n.v)) || (n.k === 'cmd' && !n.args && /^(?:var)?(?:alpha|beta|gamma|delta|epsilon|zeta|eta|theta|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|phi|chi|psi|omega)$/i.test(n.v)) || (n.k === 'cmd' && !!n.args && /^(?:mathbf|mathcal|vec|boldsymbol|mathscr|bar|hat|tilde)$/.test(n.v)));

/** A sign that joins two terms, as against one that negates. */
const joins = (nodes, i) => isSign(nodes[i]) && i > 0 && !isOperator(nodes[i - 1]);
const hasSum = (nodes) => nodes.some((_, i) => joins(nodes, i));
/** How many things are written at one level, not counting operators. */
const weight = (nodes) => nodes.reduce((sum, n) => sum + (isOperator(n) ? 0 : n.args ? n.args.reduce((s, a) => s + Math.max(1, a.k === 'group' ? weight(a.body ?? []) : 1), 0) : n.body ? Math.max(1, weight(n.body)) : 1), 0);

/** Roughly how many words a term takes to say. */
const length = (nodes) => nodes.reduce((sum, n) => sum + (isOperator(n) ? 1 : 1 + n.scripts.reduce((s, x) => s + Math.max(1, length(x.body)), 0) + (n.args ? n.args.reduce((s, a) => s + (a.k === 'group' ? length(a.body ?? []) : 1), 0) : 0) + (n.body && n.k !== 'group' ? length(n.body) : 0)), 0);

/** The letter a node stands for, for comparing one with another. */
const letter = (n) => (n.args?.[0] ? letter(n.args[0].k === 'group' ? n.args[0].body?.[0] ?? n : n.args[0]) : n.v);
function mentions(nodes, name) {
  return nodes.some((n) => ((n.k === 'char' || n.k === 'cmd') && !n.args && n.v === name) || (n.body && mentions(n.body, name)) || (n.args && mentions(n.args, name)) || n.scripts.some((s) => mentions(s.body, name)));
}

/** Whether `node` followed by the bracket `paren` is a function and its argument. */
function calls(node, paren) {
  if (!isLetter(node) || node.scripts.some((s) => s.t === '^' && !(s.body.length === 1 && s.body[0].k === 'paren') && !(s.body.length === 2 && s.body[0].v === '-'))) return false;
  const name = letter(node);
  const body = paren.body ?? [];
  if (body.some(isComma)) return true;
  if (mentions(body, name)) return false;
  if (ALWAYS.has(name)) return true;
  if (body.length === 1 && isLetter(body[0])) return OF_TIME.has(name) && !hasSum(body);
  return OF_TIME.has(name) && mentions(body, 't') && !mentions(body, 'r');
}

/** Whether what is at `i` is the differential that closes an integral: dx, dt. */
const differential = (nodes, i) => nodes[i]?.k === 'char' && nodes[i].v === 'd' && !nodes[i].scripts.length && isLetter(nodes[i + 1]) && nodes[i + 1].v !== 'd';

const POWERS = { 2: 'squared', 3: 'cubed' };

/**
 * @param {Node[]} nodes
 * @param {{ phrased: boolean, top?: boolean }} mode
 */
function write(nodes, mode) {
  const inner = { phrased: mode.phrased };
  let out = '';
  /** Whether the last thing written already ends with a pause. */
  const breathe = () => { if (!out.endsWith(say(PAUSE))) out += say(PAUSE); };

  const script = (s) => (s.t === "'" ? "'" : `${s.t}{${write(s.body, inner)}}`);
  const scripts = (n) => n.scripts.map(script).join('');
  const arg = (a) => (a.k === 'group' ? `{${write(a.body ?? [], inner)}}${scripts(a)}` : `{${plain(a)}}`);

  function plain(n) {
    if (n.k === 'char') return n.v + scripts(n);
    if (n.k === 'raw') return n.v + scripts(n);
    if (n.k === 'group') return `{${write(n.body ?? [], inner)}}${scripts(n)}`;
    if (n.k === 'paren') return `(${write(n.body ?? [], inner)})${scripts(n)}`; // square ones too: they group just the same
    if (n.k === 'set') return `\\{${write(n.body ?? [], inner)}\\}${scripts(n)}`;
    if (n.k === 'bars') return `|${write(n.body ?? [], inner)}|${scripts(n)}`;
    if (n.args) return `\\${n.v}${n.args.map(arg).join('')}${scripts(n)}`;
    return `\\${n.v} ${scripts(n)}`;
  }

  /** The power of a bracket or of bars, in words. */
  function power(n) {
    const up = n.scripts.find((s) => s.t === '^');
    const rest = n.scripts.filter((s) => s !== up);
    if (rest.some((s) => s.t === '_')) return null; // something like (…)_c, left to the engine
    const primes = rest.length;
    let words = '';
    if (primes) words += say(`${PAUSE} ${primes === 1 ? 'prime' : primes === 2 ? 'double prime' : 'triple prime'}`);
    if (up) {
      const one = up.body.length === 1 ? up.body[0] : null;
      const name = one && one.k === 'char' ? POWERS[one.v] : undefined;
      words += name ? say(`${PAUSE} ${name}`) : say(`${PAUSE} to the`) + `{${write(up.body, inner)}}`;
    }
    return words;
  }

  /** The members of a bracketed list: "t and y", "x, y, and z". */
  function list(body) {
    /** @type {Node[][]} */
    const items = [[]];
    for (const n of body) {
      if (isComma(n)) items.push([]);
      else items[items.length - 1].push(n);
    }
    const words = items.filter((x) => x.length).map((x) => `{${write(x, inner)}}`);
    if (words.length <= 1) return words.join('');
    const last = words.pop();
    return words.join(say(PAUSE)) + (words.length > 1 ? say(`${PAUSE} and`) : say('and')) + last;
  }

  // The terms of the whole expression, for pausing between long ones.
  const total = mode.top && mode.phrased ? length(nodes) : 0;
  const relations = nodes.filter(isRelation).length;
  let summed = false; // a sign has joined two terms since the last relation
  let since = 0; // length of what has been written since the last operator at this level

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const prev = nodes[i - 1];
    const next = nodes[i + 1];
    /** After something that could be taken to run on into what follows it. */
    const closes = (asFactor = true) => {
      const after = nodes[i + 1];
      if (!after || isComma(after)) return;
      if (isWords(after)) return;
      if (differential(nodes, i + 1)) {
        out += say(`${PAUSE} d`); // with the pause, or the engine reads it as another factor
        i++;
      } else if (isOperator(after)) {
        breathe();
      } else if (after.k === 'paren' && (hasSum(after.body ?? []) || after.scripts.length)) breathe();
      else if (asFactor && isAtom(after)) out += say(`${PAUSE} times`);
    };

    if (isOperator(n)) {
      if (total >= 10 && (joins(nodes, i) || isRelation(n))) {
        const long = isRelation(n) ? since >= 4 && (summed || relations > 1) : since >= 3;
        if (long) breathe();
      }
      if (joins(nodes, i) || isRelation(n)) since = 0;
      if (joins(nodes, i)) summed = true;
      else if (isRelation(n)) summed = false;
      // After words the engine would take a sign for a negation, so it is said here.
      const spokenSign = joins(nodes, i) && out.endsWith(' }') ? { '+': 'plus', '-': 'minus', pm: 'plus or minus', mp: 'minus or plus' }[n.v] : undefined;
      out += spokenSign && !n.scripts.length ? say(spokenSign) : plain(n);
      continue;
    }
    since += length([n]);

    // A function's argument that is a sum: "the cosine of the quantity omega t minus delta".
    if (isFunction(n) && next?.k === 'paren' && hasSum(next.body ?? []) && !next.scripts.length) {
      const up = n.scripts.find((s) => s.t === '^');
      const square = up && up.body.length === 1 && POWERS[up.body[0].v] ? ` ${POWERS[up.body[0].v]}` : '';
      if (!up || square) {
        out += say(`${isAtom(prev) ? 'times ' : ''}the ${FUNCTIONS[n.v]}${square} of the quantity`) + `{${write(next.body ?? [], inner)}}`;
        since += length([next]);
        i++;
        closes();
        continue;
      }
    }
    // A factor in front of something that begins with "the": N⟨v²⟩ is "N times the average of v squared".
    if (mode.phrased && isAtom(prev) && !isFunction(prev) && !/(?:times|over|of) \}$/.test(out)) {
      const begins = (n.k === 'cmd' && (n.v.startsWith('sqrt') || (LIMITED.has(n.v) && n.v !== 'max' && n.v !== 'min'))) || (n.k === 'raw' && /^\\text\{ the (?:average|inner product|partial|second partial)/.test(n.v));
      const operator = prev.k === 'cmd' && LIMITED.has(prev.v);
      if (begins && !operator) out += say('times');
    }
    // A coefficient is not applied to the function after it: F₀ cos ωt.
    if (isFunction(n) && isLetter(prev) && /^[fghFGH]$/.test(letter(prev))) out += '\\text{ }';
    // The smaller or the larger of a list.
    if (n.k === 'cmd' && (n.v === 'min' || n.v === 'max') && !n.scripts.length && next?.k === 'paren') {
      out += say(n.v === 'min' ? 'the minimum of' : 'the maximum of') + list(next.body ?? []);
      i++;
      closes();
      continue;
    }

    // The arguments of an operator, after its "of".
    if (n.k === 'group' && isWords(prev) && /\bof \}$/.test(prev.v) && (n.body ?? []).some(isComma)) {
      out += list(n.body ?? []);
      if (next?.k === 'paren' && !(next.body ?? []).some(isComma) && !hasSum(next.body ?? [])) {
        out += say('at') + `{${write(next.body ?? [], inner)}}`;
        i++;
      }
      if (!isRelation(nodes[i + 1])) closes();
      continue;
    }
    if (n.k === 'paren') {
      const body = n.body ?? [];
      const listed = body.some(isComma);
      if ((n.v.length > 1 || (n.v === '[' && listed && body.filter(isComma).length === 1 && !isAtom(prev))) && !n.scripts.length) {
        const at = body.findIndex(isComma);
        out += say(n.v.length > 1 ? 'the half open interval from' : 'the interval from') + `{${write(body.slice(0, at), inner)}}` + say('to') + `{${write(body.slice(at + 1), inner)}}`;
        closes(false);
        continue;
      }
      const called = prev && calls(prev, n);
      if (called && !n.scripts.length && (listed || hasSum(body))) {
        out += say('of') + (listed ? list(body) : `{${write(body, inner)}}`);
        // W(y₁, y₂)(t): the functions, then the point.
        if (listed && next?.k === 'paren' && !(next.body ?? []).some(isComma) && !hasSum(next.body ?? [])) {
          out += say('at') + `{${write(next.body ?? [], inner)}}`;
          i++;
        }
        if (!isRelation(nodes[i + 1])) closes();
        continue;
      }
      if (listed && !called && !n.scripts.length) {
        out += list(body);
        closes(false);
        continue;
      }
      const raised = n.scripts.length > 0;
      if (!listed && !called && (hasSum(body) || (raised && weight(body) > 1))) {
        const up = power(n);
        if (up !== null) {
          if (isAtom(prev) && !/times \}$/.test(out)) {
            if (prev?.k === 'paren' || (prev?.args && /frac/.test(prev.v)) || prev?.scripts.some((s) => s.t === '^')) breathe();
            out += say('times the quantity');
          } else out += say('the quantity');
          out += `{${write(body, inner)}}${up}`;
          closes();
          continue;
        }
      }
      // A function of one thing, next to another factor: p(t) y′ is "p of t times y prime".
      out += plain(n);
      const single = isLetter(prev) && body.length === 1 && isLetter(body[0]) && letter(body[0]) !== letter(prev);
      if ((called || single) && !raised && mode.phrased && isAtom(next) && !differential(nodes, i + 1) && !(next?.k === 'paren')) out += say('times');
      continue;
    }

    if (n.k === 'set') {
      const body = n.body ?? [];
      const bar = body.findIndex((b) => (b.k === 'char' && (b.v === ':' || b.v === '|')) || (b.k === 'cmd' && b.v === 'mid'));
      if (bar > 0) out += say('the set of') + `{${write(body.slice(0, bar), inner)}}` + say(`${PAUSE} such that`) + `{${write(body.slice(bar + 1), inner)}}`;
      else if (body.some(isComma)) out += say('the set') + list(body);
      else if (hasSum(body)) out += say(isAtom(prev) ? 'times the quantity' : 'the quantity') + `{${write(body, inner)}}${power(n) ?? ''}`;
      else { out += plain(n); continue; }
      closes(bar <= 0);
      continue;
    }
    if (n.k === 'bars') {
      const body = n.body ?? [];
      const vector = body.some((b) => b.k === 'cmd' && /^(?:mathbf|vec|boldsymbol)$/.test(b.v));
      const up = power(n);
      if (up !== null && (vector || up || hasSum(body))) {
        if (isAtom(prev) && !/times \}$/.test(out)) { if (prev?.scripts.some((s) => s.t === '^')) breathe(); out += say('times'); }
        out += (vector ? say('the magnitude of') + `{${write(body, inner)}}` : `|${write(body, inner)}|`) + up;
        closes();
        continue;
      }
      out += plain(n);
      continue;
    }

    // A fraction with a sum in it, or one multiplied by what follows.
    if (n.k === 'cmd' && n.args && /frac$/.test(n.v)) {
      out += plain(n);
      const [top, bottom] = n.args.map((a) => (a.k === 'group' ? a.body ?? [] : [a]));
      const derivative = top[0]?.v === 'd' && bottom[0]?.v === 'd';
      if (hasSum(top) || hasSum(bottom)) closes(!derivative);
      else if (!derivative && weight(bottom) > 1 && next && !isOperator(next) && !(next.k === 'paren' && hasSum(next.body ?? []))) closes();
      continue;
    }
    if (n.k === 'cmd' && n.args && n.v.startsWith('sqrt')) {
      out += plain(n);
      const body = n.args[0].k === 'group' ? n.args[0].body ?? [] : [n.args[0]];
      if (hasSum(body) || (weight(body) > 1 && next && isAtom(next))) closes();
      continue;
    }

    // A power of more than one thing, before something that would run on from it.
    out += plain(n);
    const up = n.scripts.find((s) => s.t === '^');
    if (up && !(n.k === 'cmd' && LIMITED.has(n.v)) && (hasSum(up.body) || weight(up.body) > 1)) closes();
  }
  return out;
}

/**
 * @param {string} tex
 * @param {boolean} [phrased] Also pause between the long terms of a long expression.
 */
export function inWords(tex, phrased = false) {
  try {
    return write(parse(tex), { phrased, top: true });
  } catch {
    return tex;
  }
}

const cells = (body) => body.split(/\\\\(?:\[[^\]]*\])?/).map((row) => row.split('&').map((c) => c.trim())).filter((row) => row.some(Boolean));

/** Matrices written out: "the matrix with rows 1, 2; 3, 4". A single column is a vector. */
export function matrices(tex) {
  return tex.replace(/\\begin\{([pbvBV]?matrix|smallmatrix)\}([\s\S]*?)\\end\{\1\}/g, (_, kind, body) => {
    const rows = cells(body);
    const item = (c) => `{${c || '0'}}`;
    if (rows.every((r) => r.length === 1)) return `${say(`the column ${PAUSE}`)}${rows.map((r) => item(r[0])).join(say(PAUSE))}${say(PAUSE)}`;
    const name = kind === 'vmatrix' ? 'the determinant with rows' : 'the matrix with rows';
    return `${say(`${name} ${PAUSE}`)}${rows.map((r) => r.map(item).join(say(PAUSE))).join(say(STOP))}${say(STOP)}`;
  });
}

/**
 * A function given by cases, taken apart: what comes before, each value with its condition, and
 * what comes after. Null when there are none.
 */
export function cases(tex) {
  const m = /^([\s\S]*?)\\begin\{(?:cases|dcases)\}([\s\S]*?)\\end\{(?:cases|dcases)\}([\s\S]*)$/.exec(tex);
  return m ? { before: m[1].trim(), rows: cells(m[2]), after: m[3].trim() } : null;
}

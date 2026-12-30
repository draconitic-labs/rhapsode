// Layout decisions that depend on actual glyph metrics belong here. Long material
// always has the measured reading column to fall back to.
export function compose(el) {
  const list = el.querySelector('.flow > .b-list');
  if (list && [2, 3].includes(list.children.length) && !list.querySelector('.li:not(.d0), .checked, .katex-display')) {
    el.classList.add('comparison');
    list.style.setProperty('--count', list.children.length);
    if ([...list.children].some(item => item.scrollWidth > item.clientWidth + 1 || item.offsetHeight > 470)) {
      el.classList.remove('comparison');
    }
  }
  // A paragraph that defines several named ideas gets a running index of the
  // author's actual bold terms. The index stays put as the paragraph scrolls.
  if (el.dataset.kind === 'paragraph') {
    const terms = [...el.querySelectorAll('.flow > p > .u > strong')];
    if (terms.length >= 2 && terms.length <= 5 && terms.every(t => !t.children.length && t.textContent.trim().length <= 28)) {
      const index = document.createElement('div');
      index.className = 'terms';
      for (const term of terms) {
        const entry = document.createElement('div');
        entry.textContent = term.textContent;
        entry.dataset.cue = term.parentNode.dataset.u;
        index.append(entry);
      }
      el.append(index);
      el.classList.add('indexed');
      const flow = el.querySelector('.flow');
      if (index.offsetHeight > 650 || index.scrollWidth > index.clientWidth || flow.scrollWidth > flow.clientWidth + 10) {
        index.remove();
        el.classList.remove('indexed');
      }
    }
  }
  const explanation = el.querySelector('.flow > .b-math + .b-paragraph');
  if (explanation) pairSymbols(explanation);
  const table = el.querySelector('.flow > .b-table');
  if (table) {
    // Compare magnitudes only within one column of nonnegative quantities
    // all written as numbers or all as percentages. Skip IDs and likely years.
    const rows = [...table.tBodies[0].rows];
    if (rows.length < 2) return;
    for (let i = 1; i < rows[0].cells.length; i++) {
      const head = table.tHead?.rows[0]?.cells[i]?.textContent ?? '';
      if (/\b(id|year|zip|code|date|rank|number)\b/i.test(head)) continue;
      const values = rows.map(row => /^(0|[1-9]\d*)(\.\d+)?(%)?$/.exec(row.cells[i]?.textContent.trim()));
      if (values.some(v => !v || v[3] !== values[0][3])) continue;
      const numbers = values.map(v => parseFloat(v[0]));
      const max = Math.max(...numbers);
      if (!max || !Number.isFinite(max) || numbers.every(n => n === max) || numbers.every(n => n >= 1000 && n <= 2200 && Number.isInteger(n))) continue;
      rows.forEach((row, r) => {
        const cell = row.cells[i];
        cell.classList.add('quantity');
        cell.style.setProperty('--extent', numbers[r] / max);
      });
    }
  }
}

// Repeat a colour on a symbol where it is introduced in the equation and
// where the author names it in prose. Skip powers, subscripts and ambiguous
// occurrences. No attempt to infer the meaning of a variable from the text.
function pairSymbols(prose) {
  const formula = prose.previousElementSibling;
  const variables = [...formula.querySelectorAll('.mathnormal')];
  const pairs = new Map();
  for (const inline of prose.querySelectorAll('.katex-html')) {
    const symbol = inline.textContent;
    if (!/^\p{Letter}$/u.test(symbol) || !inline.querySelector('.base > .mathnormal')) continue;
    const matches = variables.filter(v => v.textContent === symbol);
    if (matches.length !== 1 || !matches[0].parentElement.matches('.base')) continue;
    if (!pairs.has(symbol)) pairs.set(symbol, [matches[0]]);
    pairs.get(symbol).push(inline);
  }
  if (pairs.size < 2 || pairs.size > 4) return;
  let i = 0;
  for (const nodes of pairs.values()) {
    for (const node of nodes) {
      node.classList.add('paired');
      node.style.setProperty('--symbol', i / (pairs.size - 1));
    }
    i++;
  }
}

export function fitTitle(el) {
  const h = el.querySelector('h1');
  const frame = h.parentElement;
  const fits = () => frame.lastElementChild.getBoundingClientRect().bottom <= 972 &&
    frame.firstElementChild.offsetTop >= 78 && h.scrollWidth <= h.clientWidth + 2;
  // Prefer reading the title in full to a tiny contents list.
  if (!fits()) frame.querySelector('.parts')?.remove();
  let size = parseFloat(getComputedStyle(h).fontSize);
  while (!fits() && size > 52) {
    size *= 0.91;
    h.style.fontSize = size + 'px';
  }
  if (!fits()) frame.style.zoom = String(Math.min(1, 860 / frame.scrollHeight, frame.clientWidth / frame.scrollWidth));
}

// On SVG plots the axes, legend and annotations should already be there while
// the traces are being drawn. Use a second SVG *image*, never insert document
// markup into the player DOM. Unrecognised drawings keep the normal reveal.
export async function preparePlot(img) {
  if (!/\.svg(?:$|[?#])/i.test(img.src)) return;
  try {
    const res = await fetch(img.src);
    if (!res.ok) return;
    const text = await res.text();
    if (text.length > 2_000_000) return;
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const root = doc.documentElement;
    if (root.localName !== 'svg') return;
    const width = root.viewBox.baseVal.width;
    if (!width) return;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const traces = [];
    for (const p of doc.querySelectorAll('path[fill="none"][stroke][d]')) {
      const d = p.getAttribute('d');
      if ((!/[cCsSqQtTaA]/.test(d) && d.length < 65) || /[zZ]/.test(d) || p.closest('defs,marker,symbol,clipPath,mask') || p.hasAttribute('stroke-dasharray')) continue;
      path.setAttribute('d', d);
      const len = path.getTotalLength();
      if (!len || Math.abs(path.getPointAtLength(len).x - path.getPointAtLength(0).x) < width * 0.42) continue;
      p.setAttribute('opacity', '0.13');
      traces.push(p);
    }
    if (!traces.length || traces.length > 12) return;
    const plate = new Image();
    plate.src = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' }));
    try { await plate.decode(); } finally { URL.revokeObjectURL(plate.src); }
    plate.className = 'plot-base';
    plate.alt = '';
    img.before(plate);
    img.parentElement.classList.add('plot');
    illustrate(img, root, traces);
  } catch {
    // The original image remains usable even when a plot cannot be separated.
  }
}

// A short comparison directly followed by a labelled line chart can borrow
// its curves. Only match a unique legend colour and an explicit label from
// the item. Never infer a series by its position in the file.
function illustrate(img, root, paths) {
  const previous = img.closest('.scene')?.previousElementSibling;
  if (!previous?.matches('.comparison') || !paths.every(p => p.parentElement === root && !p.hasAttribute('transform'))) return;
  const rows = [...previous.querySelectorAll('.li')];
  if (paths.length !== rows.length) return;
  const labels = [...root.querySelectorAll('text[fill]')];
  const words = text => text.toLowerCase().trim().replace(/[.:]$/, '');
  const matches = rows.map(row => {
    const name = words(row.querySelector('strong')?.textContent ?? '');
    const candidates = labels.filter(label => {
      const key = words(label.textContent);
      return key && name === key;
    });
    if (candidates.length !== 1) return;
    const color = candidates[0].getAttribute('fill');
    const series = paths.filter(p => p.getAttribute('stroke') === color);
    if (series.length === 1 && /^#[\da-f]{3,8}$/i.test(color)) return series[0];
  });
  if (matches.includes(undefined) || new Set(matches).size !== rows.length) return;
  const ns = 'http://www.w3.org/2000/svg';
  for (const [i, row] of rows.entries()) {
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', root.getAttribute('viewBox'));
    svg.setAttribute('class', 'trace');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', matches[i].getAttribute('d'));
    path.setAttribute('pathLength', '1');
    const color = matches[i].getAttribute('stroke');
    row.style.setProperty('--curve', color);
    const tip = document.createElementNS(ns, 'circle');
    tip.setAttribute('r', String(root.viewBox.baseVal.width * 0.017));
    svg.append(path, tip);
    row.prepend(svg);
  }
  previous.classList.add('illustrated');
}

export function traceAnimation(row, part) {
  const path = row.querySelector('.trace path');
  if (!path) return null;
  const from = part.from;
  const to = Math.min(part.until, from + 2.25);
  const length = path.getTotalLength();
  const tip = row.querySelector('.trace circle');
  const key = t => Math.min(1, Math.max(0, (t - from) / (to - from))).toFixed(4);
  const draw = t => {
    const progress = Number(key(t));
    const point = path.getPointAtLength(length * progress);
    path.style.strokeDashoffset = String(1 - progress);
    tip.setAttribute('cx', point.x);
    tip.setAttribute('cy', point.y);
  };
  return { from, to, key, draw };
}

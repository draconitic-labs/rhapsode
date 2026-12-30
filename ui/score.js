// @ts-check
/**
 * The timeline: the whole document drawn as time. From the top: a ruler, the chapters by name, a
 * bar for every part (taller for a figure or an equation than for a sentence), and a line under
 * them showing which sentences the chosen voice has spoken already. Timing that is only estimated
 * is drawn as outlines; a narrated document is drawn solid. A long document can be looked at
 * closer, and a small map below then shows where.
 */
import { $, clock, hueColour } from './base.js';

/** How tall each kind of block stands. */
const HEIGHT = { paragraph: 0.42, list: 0.42, quote: 0.5, heading: 0.56, table: 0.66, code: 0.74, diagram: 0.74, math: 0.86, figure: 1, rule: 0.16, title: 0.62 };
export const KINDS = { paragraph: 'Paragraph', list: 'List', quote: 'Quote', heading: 'Heading', table: 'Table', code: 'Code', diagram: 'Diagram', math: 'Equation', figure: 'Figure', rule: 'Line', title: 'Heading' };
/** Rows of the drawing, in pixels: ruler, chapters, parts, what is spoken. */
const Y = { ruler: 18, chapter: [22, 41], parts: 49, ready: 9 };

const box = $('score');
const canvas = /** @type {HTMLCanvasElement} */ ($('ribbon'));
const map = $('minimap');
const mapCanvas = /** @type {HTMLCanvasElement} */ ($('minimap-canvas'));

/** @type {any} */ let plan = null;
/** @type {any[]} */ let lines = [];
/** @type {{ u: string, x0: number, x1: number, kind: string, hue: number }[]} */
let bars = [];
/** @type {Record<string, boolean> | null} */ let ready = null;
let time = 0;
/** The stretch of time on show. */
let a = 0;
let b = 1;
let seek = (/** @type {number} */ _t) => {};

/** The parts of a plan as bars. */
export function barsOf(p, script) {
  const out = [];
  for (const scene of p.scenes) {
    const hue = p.chapters[scene.chapter]?.hue ?? 0;
    if (scene.kind === 'title') out.push({ u: script.find((l) => l.start >= scene.start - 0.001 && l.start < scene.end)?.id ?? '', x0: scene.start, x1: scene.end, kind: 'title', hue });
    else for (const item of scene.items) for (const part of item.parts) out.push({ u: part.u, x0: part.start, x1: part.end, kind: item.kind, hue });
  }
  return out;
}

export function setScore(nextPlan, script, onSeek) {
  const was = plan?.duration;
  plan = nextPlan;
  lines = script;
  bars = barsOf(plan, script);
  seek = onSeek;
  if (was !== plan.duration) [a, b] = [0, plan.duration];
  paintZoom();
}
/** Which sentences the chosen voice has spoken already, by utterance id. */
export function setReady(which) {
  ready = which;
  draw();
}

export function moveTo(t, following = false) {
  time = t;
  // While playing close up, the view turns over a page when the playhead reaches its edge.
  if (following && zoomed() && (t > b || t < a)) look(t - (b - a) * 0.06, b - a);
  else draw();
}

const zoomed = () => Boolean(plan) && b - a < plan.duration * 0.995;

/** Shows `length` seconds from `start`, kept inside the document. */
function look(start, length) {
  const d = plan.duration;
  const len = Math.max(Math.min(20, d), Math.min(d, length));
  a = Math.max(0, Math.min(d - len, start));
  b = a + len;
  paintZoom();
  draw();
}
function zoom(factor, about = time >= a && time <= b ? time : (a + b) / 2) {
  if (!plan) return;
  const len = (b - a) * factor;
  look(about - ((about - a) / (b - a)) * len, len);
}
function paintZoom() {
  map.hidden = !zoomed();
  /** @type {HTMLButtonElement} */ ($('zoom-out')).disabled = !zoomed();
  /** @type {HTMLButtonElement} */ ($('zoom-fit')).disabled = !zoomed();
  /** @type {HTMLButtonElement} */ ($('zoom-in')).disabled = !plan || b - a <= 20.5 || plan.duration <= 20;
}

// ───────────────────────────── Drawing ─────────────────────────────

/** @type {{ ground: string, line: string, ink: string, ink2: string, ink3: string, font: string } | null} */
let paint = null;
/**
 * The page's own colours and face, from the stylesheet's tokens, so the drawing changes when
 * they do. The chapters' colours come from the ramp, through hueColour.
 */
function tokens() {
  if (paint) return paint;
  const css = getComputedStyle(document.documentElement);
  const token = (/** @type {string} */ name) => css.getPropertyValue(`--${name}`).trim();
  paint = { ground: token('ground'), line: token('line'), ink: token('ink'), ink2: token('ink-2'), ink3: token('ink-3'), font: `400 ${token('t-xs')} ${token('sans')}` };
  return paint;
}

function context(/** @type {HTMLCanvasElement} */ c) {
  const ratio = window.devicePixelRatio || 1;
  const w = c.clientWidth;
  const h = c.clientHeight;
  if (c.width !== Math.round(w * ratio) || c.height !== Math.round(h * ratio)) {
    c.width = Math.max(1, Math.round(w * ratio));
    c.height = Math.max(1, Math.round(h * ratio));
  }
  const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, h);
  return { g, w, h };
}

const STEPS = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

export function draw() {
  const { g, w, h } = context(canvas);
  if (!plan) return;
  const x = (t) => ((t - a) / (b - a)) * w;
  const crisp = (v) => Math.round(v);
  const draft = plan.mode === 'draft';
  const t0 = tokens();

  // The ruler.
  const step = STEPS.find((s) => (s / (b - a)) * w >= 84) ?? 7200;
  g.font = t0.font;
  g.textBaseline = 'middle';
  for (let t = Math.ceil(a / step) * step; t <= b; t += step) {
    const px = crisp(x(t));
    g.fillStyle = t0.line;
    g.fillRect(px, 0, 1, h - Y.ready + 2);
    if (px > w - 44) continue;
    g.fillStyle = t0.ink3;
    g.fillText(clock(t), px + 5, 8);
  }

  // The chapters by name.
  plan.chapters.forEach((chapter, i) => {
    const end = plan.chapters[i + 1]?.start ?? plan.duration;
    if (end < a || chapter.start > b) return;
    const x0 = Math.max(0, crisp(x(chapter.start)));
    const x1 = Math.min(w, crisp(x(end)) - 2);
    if (x1 - x0 < 1) return;
    const [top, bottom] = Y.chapter;
    g.fillStyle = t0.ground;
    g.fillRect(x0, top, x1 - x0, bottom - top);
    g.fillStyle = hueColour(chapter.hue, time >= chapter.start && time < end ? 0.36 : 0.2);
    g.fillRect(x0, top, x1 - x0, bottom - top);
    g.fillStyle = hueColour(chapter.hue);
    g.fillRect(x0, top, Math.min(2, x1 - x0), bottom - top);
    if (x1 - x0 < 46) return;
    g.save();
    g.beginPath();
    g.rect(x0, top, x1 - x0 - 4, bottom - top);
    g.clip();
    g.fillStyle = t0.ink;
    g.fillText(chapter.title, x0 + 9, (top + bottom) / 2 + 0.5);
    g.restore();
  });

  // The parts, what has been read at full strength.
  const base = h - Y.ready - 4;
  const room = base - Y.parts;
  const head = x(time);
  for (const bar of bars) {
    if (bar.x1 < a || bar.x0 > b) continue;
    const x0 = crisp(x(bar.x0));
    const wide = x(bar.x1) - x(bar.x0);
    const x1 = Math.max(x0 + 1, crisp(x(bar.x1)) - (wide > 3 ? 1 : 0));
    const tall = Math.max(3, Math.round((HEIGHT[bar.kind] ?? 0.34) * room));
    const split = Math.min(Math.max(head, x0), x1);
    for (const [from, to, body, top] of [[x0, split, draft ? 0.24 : 0.5, 1], [split, x1, draft ? 0.1 : 0.24, 0.6]]) {
      if (to <= from) continue;
      g.fillStyle = hueColour(bar.hue, body);
      g.fillRect(from, base - tall, to - from, tall);
      g.fillStyle = hueColour(bar.hue, top);
      g.fillRect(from, base - tall, to - from, 2);
    }
    const name = KINDS[bar.kind];
    if (name && tall >= 16 && wide > g.measureText(name).width + 20 && x0 >= 0) {
      g.fillStyle = hueColour(bar.hue);
      g.fillText(name, x0 + 7, base - tall / 2 + 1);
    }
  }

  // What the chosen voice has spoken already.
  for (const bar of bars) {
    const said = ready?.[bar.u];
    if (said === undefined || bar.x1 < a || bar.x0 > b) continue;
    const x0 = crisp(x(bar.x0));
    g.fillStyle = said ? t0.ink2 : t0.line;
    g.fillRect(x0, h - 4, Math.max(1, crisp(x(bar.x1)) - x0 - (x(bar.x1) - x(bar.x0) > 3 ? 1 : 0)), 3);
  }

  const place = $('playhead');
  place.hidden = time < a || time > b;
  place.style.left = `${((time - a) / (b - a)) * 100}%`;
  if (!map.hidden) drawMap();
}

function drawMap() {
  const { g, w, h } = context(mapCanvas);
  const d = plan.duration;
  plan.chapters.forEach((chapter, i) => {
    const end = plan.chapters[i + 1]?.start ?? d;
    const x0 = Math.round((chapter.start / d) * w);
    g.fillStyle = hueColour(chapter.hue, 0.45);
    g.fillRect(x0, h / 2 - 1.5, Math.max(1, Math.round((end / d) * w) - x0 - 2), 3);
  });
  g.strokeStyle = tokens().ink;
  g.lineWidth = 1;
  g.strokeRect(Math.round((a / d) * w) + 0.5, 0.5, Math.max(6, Math.round(((b - a) / d) * w) - 1), h - 1);
  g.fillStyle = tokens().ink;
  g.fillRect(Math.round((time / d) * w), 0, 1, h);
}

// ───────────────────────────── The pointer and the keyboard ─────────────────────────────

const timeAt = (e) => {
  const r = box.getBoundingClientRect();
  return a + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (b - a);
};
/** Index of the last entry of a list sorted by `start` that has begun by time t. */
export function indexAt(list, t) {
  let lo = 0;
  let hi = list.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].start <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

box.addEventListener('pointerdown', (e) => {
  if (!plan || e.button) return;
  box.setPointerCapture(e.pointerId);
  seek(timeAt(e));
});
box.addEventListener('pointermove', (e) => {
  if (!plan) return;
  const t = timeAt(e);
  if (box.hasPointerCapture(e.pointerId)) seek(t);
  const line = lines[indexAt(lines, t)];
  const bar = bars.find((r) => r.x0 <= t && t < r.x1);
  const hover = $('hover');
  hover.hidden = false;
  const said = line && ready?.[line.id];
  hover.innerHTML = '<b></b><i></i><span></span>';
  /** @type {HTMLElement} */ (hover.querySelector('b')).textContent = clock(t);
  /** @type {HTMLElement} */ (hover.querySelector('i')).textContent = [bar ? KINDS[bar.kind] : 'Pause', said === true && 'already spoken', said === false && 'not spoken yet'].filter(Boolean).join(', ');
  /** @type {HTMLElement} */ (hover.querySelector('span')).textContent = line?.display ?? '';
  const r = box.getBoundingClientRect();
  hover.style.left = `${Math.max(0, Math.min(e.clientX - r.left - hover.offsetWidth / 2, r.width - hover.offsetWidth))}px`;
});
box.addEventListener('pointerleave', () => ($('hover').hidden = true));
box.addEventListener(
  'wheel',
  (e) => {
    if (!plan) return;
    if (e.ctrlKey) zoom(Math.exp(e.deltaY * 0.002), timeAt(e));
    else if (zoomed()) look(a + ((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / box.clientWidth) * (b - a), b - a);
    else return;
    e.preventDefault();
  },
  { passive: false },
);
box.addEventListener('keydown', (e) => {
  if (!plan) return;
  const chapter = indexAt(plan.chapters, time);
  const line = indexAt(lines, time);
  const to = {
    ArrowRight: e.shiftKey ? lines[line + 1]?.start : time + 5,
    ArrowLeft: e.shiftKey ? lines[Math.max(0, line - 1)]?.start : time - 5,
    PageDown: plan.chapters[chapter + 1]?.start ?? plan.duration,
    PageUp: plan.chapters[Math.max(0, time - plan.chapters[chapter]?.start > 1.5 ? chapter : chapter - 1)]?.start,
    Home: 0,
    End: plan.duration,
  }[e.key];
  if (to !== undefined) {
    e.preventDefault();
    seek(to + (e.key.startsWith('Arrow') && !e.shiftKey ? 0 : 0.01));
  } else if (e.key === '+' || e.key === '=') zoom(0.6);
  else if (e.key === '-') zoom(1 / 0.6);
  else if (e.key === '0') look(0, plan.duration);
});
$('zoom-in').addEventListener('click', () => zoom(0.5));
$('zoom-out').addEventListener('click', () => zoom(2));
$('zoom-fit').addEventListener('click', () => plan && look(0, plan.duration));

const mapTo = (e) => {
  const r = map.getBoundingClientRect();
  look(((e.clientX - r.left) / r.width) * plan.duration - (b - a) / 2, b - a);
};
map.addEventListener('pointerdown', (e) => {
  map.setPointerCapture(e.pointerId);
  mapTo(e);
});
map.addEventListener('pointermove', (e) => map.hasPointerCapture(e.pointerId) && mapTo(e));

new ResizeObserver(() => plan && draw()).observe(box);

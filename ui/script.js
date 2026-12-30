// @ts-check
/**
 * The script: the document as it will be said, chapter by chapter. A sentence can be heard, said
 * in other words, or its block left out of this video; a chapter can be left out whole. What has
 * been left out stays in its place, struck through, and can be put back.
 */
import { $, clock, el, plural } from './base.js';
import { KINDS, indexAt } from './score.js';

const list = $('script');
const find = /** @type {HTMLInputElement} */ ($('script-find'));

/** @type {any} */ let doc = null;
/** @type {any} */ let plan = null;
/** @type {any[]} */ let lines = [];
/** Set by the studio. @type {{ seek: (t: number) => void, own: (changes: any) => void, hear: (button: HTMLElement, text: string) => void }} */
let on = { seek() {}, own() {}, hear() {} };
/** The row of each line, by its index. @type {Map<number, HTMLElement>} */
const rows = new Map();
/** The row the voice is on. @type {HTMLElement | null} */
let here = null;
/** The index of that row's line, or -1. */
let hereIndex = -1;
/** Lines where something in the file could not be read or shown, by index, in order. @type {number[]} */
let toCheck = [];
let follow = true;
/** What can be pressed beside each row; made when the row is first pointed at. @type {WeakMap<Element, () => (HTMLElement | null | false)[]>} */
const actions = new WeakMap();

export function setScript(nextDoc, nextPlan, nextLines, handlers) {
  doc = nextDoc;
  plan = nextPlan;
  lines = nextLines;
  on = handlers;
  paint();
}

/** What kind of block each utterance belongs to. */
function kindsOf() {
  const kinds = new Map();
  for (const scene of plan.scenes) for (const item of scene.items ?? []) for (const part of item.parts) kinds.set(part.u, item.kind);
  return kinds;
}

function button(text, label, fn, more = {}) {
  const b = el('button', { type: 'button', textContent: text, 'aria-label': label, title: label, ...more });
  b.addEventListener('click', () => fn(b));
  return b;
}

function paint() {
  const top = list.scrollTop;
  rows.clear();
  here = null;
  list.replaceChildren();
  const fragment = document.createDocumentFragment();
  const kinds = kindsOf();
  /** What the server found to look at, by utterance. */
  const checks = new Map((doc.check ?? []).map((c) => [c.id, c]));
  toCheck = [];
  const leftOut = doc.outline.filter((r) => r.omitted === 'here').map((r) => r.title);
  const skipped = doc.dropped.map((d) => d.id);
  /** Blocks left out, by the block they followed. */
  const after = new Map();
  for (const d of doc.dropped) after.set(d.after, [...(after.get(d.after) ?? []), d]);
  const dropped = (blockId) => {
    for (const d of after.get(blockId) ?? []) {
      const li = el('li', { class: 'dropped' }, el('div', { class: 'go' }, el('time', {}), el('span', { textContent: d.text || (KINDS[d.kind] ?? 'Block') })));
      li.append(el('div', { class: 'acts' }, button('Put back', `Put this ${(KINDS[d.kind] ?? 'block').toLowerCase()} back`, () => on.own({ skip: skipped.filter((id) => id !== d.id) }))));
      fragment.append(li);
      dropped(d.id);
    }
    after.delete(blockId);
  };

  dropped(null);
  let i = 0;
  for (const row of doc.outline) {
    const chapter = row.chapter === null ? null : plan.chapters[row.chapter];
    const go = el(chapter ? 'button' : 'div', { class: 'go', ...(chapter ? { type: 'button', tabIndex: -1 } : {}) }, el('time', { textContent: chapter ? clock(chapter.start) : '' }), el('span', { textContent: row.title }));
    const li = el('li', { class: `chapter${row.omitted ? ' omitted' : ''}` }, go);
    if (chapter) {
      li.style.setProperty('--h', String(chapter.hue));
      go.addEventListener('click', () => on.seek(chapter.start + 0.01));
    }
    if (!row.opening) {
      const everywhere = row.omitted === 'everywhere';
      const label = everywhere ? 'Left out of every video, under Reading' : row.omitted ? `Put “${row.title}” back` : `Leave “${row.title}” out of this video`;
      li.append(el('div', { class: 'acts' }, button(row.omitted ? (everywhere ? 'Left out of every video' : 'Put back') : 'Leave out', label, () => on.own({ omit: row.omitted ? leftOut.filter((t) => t !== row.title) : [...leftOut, row.title] }), { disabled: everywhere })));
    }
    fragment.append(li);
    if (!chapter) continue;

    const end = plan.chapters[row.chapter + 1]?.start ?? Infinity;
    let first = true;
    for (; i < lines.length && lines[i].start < end - 0.001; i++) {
      const line = lines[i];
      const kind = kinds.get(line.id) ?? 'title';
      // The heading that opens a chapter is the chapter's own row.
      if (first && (kind === 'title' || kind === 'heading')) rows.set(i, li);
      else {
        const speech = line.kind === 'speech';
        const seconds = Math.max(1, Math.round(line.end - line.start));
        const check = checks.get(line.id);
        const text = speech ? line.spoken : `${check?.label || line.display || KINDS[kind] || 'Pause'}, shown for ${plural(seconds, 'second')}`;
        const sentence = el('button', { type: 'button', class: 'go', tabIndex: -1, ...(check ? { title: check.note } : {}) }, el('time', { textContent: clock(line.start) }), el('span', { textContent: text }));
        sentence.addEventListener('click', () => on.seek(line.start + 0.01));
        const item = el('li', { class: [!speech && 'hold', check && 'check', line.written !== undefined && 'reworded'].filter(Boolean).join(' ') }, sentence);
        if (check) toCheck.push(i);
        item.style.setProperty('--h', String(chapter.hue));
        item.dataset.i = String(i);
        rows.set(i, item);
        const what = (KINDS[kind] ?? 'block').toLowerCase();
        actions.set(item, () => [
          speech && button('Hear', 'Hear this sentence in the chosen voice', (b) => on.hear(b, line.spoken)),
          speech && button('Reword', line.written !== undefined ? 'Reworded. Change what is said here' : 'Change what is said here', () => reword(item, line)),
          button('Leave out', `Leave this ${what} out of this video`, () => on.own({ skip: [...skipped, line.blockId] })),
        ]);
        fragment.append(item);
      }
      first = false;
      if (lines[i + 1]?.blockId !== line.blockId) dropped(line.blockId);
    }
  }
  // Anything left out whose neighbour has gone too is listed at the end.
  for (const id of [...after.keys()]) dropped(id);
  list.append(fragment);
  list.scrollTop = top;
  $('to-check').hidden = !toCheck.length;
  $('to-check').textContent = `${toCheck.length} to check`;
  search();
}

// Each press goes to the next place to check after the one being read, and round again.
$('to-check').addEventListener('click', () => {
  const next = toCheck.find((i) => i > hereIndex) ?? toCheck[0];
  if (next !== undefined) on.seek(lines[next].start + 0.01);
});

/** The actions of a row are made when it is first pointed at or reached: a long document has thousands of rows. */
function arm(e) {
  const li = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest('li'));
  const make = li && actions.get(li);
  if (!li || !make || li.querySelector('.acts')) return;
  li.append(el('div', { class: 'acts' }, ...make()));
}
list.addEventListener('pointerover', arm);
list.addEventListener('focusin', arm);

// One row at a time is in the tab order; the arrow keys move between rows.
list.addEventListener('keydown', (e) => {
  const go = /** @type {HTMLElement} */ (e.target).closest('.go');
  if (!go || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
  e.preventDefault();
  let li = go.closest('li');
  do li = /** @type {HTMLLIElement | null} */ (e.key === 'ArrowDown' ? li?.nextElementSibling : li?.previousElementSibling);
  while (li && (li.hidden || !li.offsetHeight || !li.querySelector('button.go')));
  if (li) enter(li);
});
function enter(li) {
  for (const b of list.querySelectorAll('.go[tabindex="0"]')) /** @type {HTMLElement} */ (b).tabIndex = -1;
  const go = /** @type {HTMLElement} */ (li.querySelector('.go'));
  go.tabIndex = 0;
  go.focus({ preventScroll: true });
  li.scrollIntoView({ block: 'nearest' });
}

/** Shows which line is being read. */
export function markLine(index, playing) {
  const li = rows.get(index) ?? null;
  hereIndex = index;
  if (li === here) return;
  here?.classList.remove('here');
  here = li;
  if (!li) return;
  li.classList.add('here');
  const go = /** @type {HTMLElement | null} */ (li.querySelector('.go'));
  if (go && !list.contains(document.activeElement)) {
    for (const b of list.querySelectorAll('.go[tabindex="0"]')) /** @type {HTMLElement} */ (b).tabIndex = -1;
    go.tabIndex = 0;
  }
  if (follow && (playing || !list.matches(':hover'))) show(li);
}

/** Brings a row a third of the way down the list. */
function show(li) {
  if (li.hidden) return;
  list.scrollTop = li.offsetTop - list.offsetTop - list.clientHeight / 3;
}

/** Opens one sentence for rewording: other words for the voice, without touching the file. */
function reword(li, line) {
  if (li.classList.contains('editing')) return;
  const area = /** @type {HTMLTextAreaElement} */ (el('textarea', { value: line.spoken, rows: 3, 'aria-label': 'What the voice says for this sentence' }));
  const act = (text, fn, cls = 'quiet-button') => {
    const b = el('button', { type: 'button', class: cls, textContent: text });
    b.addEventListener('click', () => fn(b));
    return b;
  };
  const close = () => {
    box.remove();
    li.classList.remove('editing');
  };
  const save = () => on.own({ says: { [line.id]: area.value === line.written ? '' : area.value } });
  const box = el(
    'div',
    { class: 'reword' },
    area,
    el('div', { class: 'reword-actions' }, act('Save', save, 'button'), act('Hear', (b) => on.hear(b, area.value)), line.written !== undefined && act('Use the file’s words', () => on.own({ says: { [line.id]: '' } })), act('Cancel', close)),
  );
  area.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save();
  });
  li.classList.add('editing');
  li.append(box);
  area.focus();
}

/** Opens the line being read for rewording. */
export function rewordLine(index) {
  const li = rows.get(index);
  if (!li || !lines[index] || li.classList.contains('chapter')) return;
  chaptersOnly(false);
  if (find.value) {
    find.value = '';
    search();
  }
  show(li);
  reword(li, lines[index]);
}
/** The block of a line, left out of this video. */
export const skipLine = (index) => lines[index] && on.own({ skip: [...doc.dropped.map((d) => d.id), lines[index].blockId] });
/** Whether a line can be reworded or left out: the heading that opens a chapter is left out with its chapter. */
export const isSentence = (index) => Boolean(rows.get(index) && !rows.get(index)?.classList.contains('chapter'));

// ───────────────────────────── Finding ─────────────────────────────

function search() {
  const q = find.value.trim().toLowerCase();
  for (const m of list.querySelectorAll('mark')) {
    const span = /** @type {HTMLElement} */ (m.parentElement);
    span.textContent = span.textContent;
  }
  list.querySelector('.none')?.remove();
  let found = 0;
  let chapter = /** @type {HTMLElement | null} */ (null);
  for (const li of /** @type {NodeListOf<HTMLElement>} */ (list.querySelectorAll(':scope > li'))) {
    const span = /** @type {HTMLElement} */ (li.querySelector('.go span'));
    const at = q ? (span.textContent ?? '').toLowerCase().indexOf(q) : -1;
    li.hidden = Boolean(q) && at === -1;
    if (li.classList.contains('chapter')) chapter = li;
    if (at === -1) continue;
    found++;
    if (chapter) chapter.hidden = false;
    const text = span.textContent ?? '';
    span.replaceChildren(text.slice(0, at), el('mark', { textContent: text.slice(at, at + q.length) }), text.slice(at + q.length));
  }
  $('script-count').textContent = q ? `${found} found` : '';
  if (q && !found) list.append(el('li', { class: 'none', textContent: `Nothing in this document says “${find.value.trim()}”.` }));
}
find.addEventListener('input', () => {
  search();
  if (!find.value && here) show(here);
});
find.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && find.value) {
    e.stopPropagation();
    find.value = '';
    search();
    if (here) show(here);
  }
  if (e.key === 'Enter') {
    // Each press goes to the next sentence found, after the one being read.
    const hits = [...list.querySelectorAll('mark')].map((m) => Number(/** @type {HTMLElement} */ (m.closest('li')).dataset.i)).filter((n) => Number.isFinite(n));
    const now = here?.dataset.i ? Number(here.dataset.i) : -1;
    const next = hits.find((n) => n > now) ?? hits[0];
    if (next !== undefined) on.seek(lines[next].start + 0.01);
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    const first = [...list.children].find((li) => !(/** @type {HTMLElement} */ (li).hidden) && li.querySelector('button.go'));
    if (first) enter(first);
  }
});

function chaptersOnly(yes) {
  list.classList.toggle('chapters-only', yes);
  $('script-chapters').setAttribute('aria-pressed', String(yes));
  if (here && !yes) show(here);
}
$('script-chapters').addEventListener('click', () => chaptersOnly(!list.classList.contains('chapters-only')));

function setFollow(yes) {
  follow = yes;
  $('script-follow').setAttribute('aria-pressed', String(yes));
  if (yes && here) show(here);
}
$('script-follow').addEventListener('click', () => setFollow(!follow));
// Turning the wheel over the script means it is being read by eye: it stays where it is put.
list.addEventListener('wheel', () => follow && setFollow(false), { passive: true });

export const lineAt = (t) => indexAt(lines, t);

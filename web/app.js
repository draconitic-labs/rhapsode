// @ts-check
/** The page: a document's words on one side, its film on the other. */
import { documents, dropped, fetchSource } from './files.js';
import { Narrator, Voice, soundKey } from './narrator.js';
import { Stage, colourOf } from './stage.js';

const HOME = new URL('./', import.meta.url).href;
/** @type {any} */ (globalThis).rhapsodeHome = HOME;

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const clock = (/** @type {number} */ s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export const VOICES = {
  af_heart: 'Heart, American',
  af_bella: 'Bella, American',
  af_nicole: 'Nicole, American, hushed',
  am_michael: 'Michael, American',
  am_puck: 'Puck, American',
  bf_emma: 'Emma, British',
  bm_george: 'George, British',
  bm_fable: 'Fable, British',
};
const asked = new URLSearchParams(location.search);
const TITLE = document.title;
const THEMES = ['nocturne', 'folio', 'drafting', 'marquee'];

/** The reading stages, which are fetched once the page has been drawn. */
let reading;
const film = () => (reading ??= import('./film.js'));

const voice = new Voice(HOME);
const stage = new Stage($('stage'), HOME);
/** @type {Map<string, import('./narrator.js').Sound>} */
const sounds = new Map();
/** @type {Record<string, any>} */
const themes = {};

const state = {
  /** @type {import('./files.js').Source | null} */
  source: null,
  /** @type {import('./film.js').Film | null} */
  film: null,
  /** @type {import('../src/types').Plan | null} */
  plan: null,
  /** @type {import('../src/types').Timeline | null} */
  timeline: null,
  /** @type {Narrator | null} */
  narrator: null,
  /** The sample's own narration, until its words or its reader change. @type {any} */
  sample: null,
  theme: 'nocturne',
  voiceId: 'af_heart',
  speed: 1,
  omit: new Set(),
};

// Inside another page's window there is no room for a site's header.
document.documentElement.classList.toggle('bare', window !== top || asked.has('window'));

// ───────────────────────────── Opening ─────────────────────────────

let reads = 0;
/**
 * Reads the document again and shows it. The place in the film is kept, or moved to the first
 * sentence that is new.
 * @param {{ fresh?: boolean, retime?: boolean }} [how]
 */
async function show(how = {}) {
  const turn = ++reads;
  const { source } = state;
  if (!source) return;
  const f = await film();
  themes[state.theme] ??= await fetch(`${HOME}themes/${state.theme}/theme.json`).then((r) => r.json());
  const next = how.retime && state.film ? state.film : await f.read(source, { omit: [...state.omit] });
  if (turn !== reads) return;

  const { sample } = state;
  const speech = next.script.utterances;
  const asRecorded = sample && sample.voice === state.voiceId && state.speed === 1 && speech.length === sample.lengths.length && speech.every((u, i) => u.spoken === (sample.spoken[i] ??= u.spoken));
  const timeline = asRecorded ? f.spokenTimeline(next.script, (id) => sample.lengths[speech.findIndex((u) => u.id === id)]) : next.draft;

  const was = state.film;
  const old = state.narrator;
  let t = 0;
  if (!how.fresh && was && state.timeline) {
    const before = was.script.utterances.map((u) => u.spoken);
    const k = speech.findIndex((u, i) => u.spoken !== before[i]);
    if (how.retime || k < 0) t = Math.min(timeline.duration, (old?.time() ?? 0) * (timeline.duration / state.timeline.duration));
    else t = timeline.cues[k].end - 0.02;
  }
  const playing = !how.fresh && old?.playing;
  old?.close();

  const plan = next.plan(timeline, { look: {}, theme: { id: state.theme, ramp: themes[state.theme].ramp } });
  Object.assign(state, { film: next, plan, timeline });
  const narrator = new Narrator({ script: next.script, timeline, voice, voiceId: state.voiceId, speed: state.speed, sounds, context });
  narrator.addEventListener('change', paint);
  state.narrator = narrator;
  narrator.seek(t);
  drawTimeline();
  drawChapters();
  $('title').textContent = plan.title;
  document.title = state.sample ? TITLE : plan.title;
  $('title').title = plan.title;
  await stage.show(plan, () => state.narrator?.time() ?? 0);
  if (playing) play();
  paint();
  note(next.doc.warnings.length ? next.doc.warnings.join('\n') : '');
}

/** @param {import('./files.js').Source} source @param {any} [sample] */
async function open(source, sample = null) {
  state.narrator?.pause();
  const was = { ...state };
  Object.assign(state, { source, sample, omit: new Set() });
  if (!sample) state.film = null;
  $('text').value = source.text;
  mirror();
  try {
    if (!sample) {
      const { REFERENCE } = await film();
      state.omit = new Set(REFERENCE);
    }
    await show({ fresh: true });
    document.body.classList.toggle('own', !sample);
    if (!sample) $('stage').scrollIntoView({ block: 'nearest' });
  } catch (err) {
    note(/** @type {Error} */ (err).message, true);
    if (was.film) Object.assign(state, { source: was.source, sample: was.sample, film: was.film, omit: was.omit });
  }
}

async function openFiles(/** @type {Map<string, Blob>} */ files) {
  const list = documents(files);
  if (!list.length) return note('There is no Markdown file among those.', true);
  const take = async (/** @type {string} */ path) => {
    const text = await /** @type {Blob} */ (files.get(path)).text();
    history.replaceState(null, '', location.pathname);
    await open({ name: path, text, files, base: '' });
  };
  // A folder of notes: the rest are a choice away.
  const pick = $('documents');
  pick.replaceChildren(...list.slice(0, 500).map((p) => new Option(p, p)));
  $('documents-row').hidden = list.length < 2;
  pick.onchange = () => take(pick.value);
  await take(list[0]);
}

async function openAddress(/** @type {string} */ said) {
  note('Reading the file.');
  try {
    const source = await fetchSource(said);
    $('documents-row').hidden = true;
    history.replaceState(null, '', `${location.pathname}?from=${encodeURIComponent(said).replace(/%2F/g, '/').replace(/%3A/g, ':')}`);
    await open(source);
  } catch (err) {
    note(/** @type {Error} */ (err).message, true);
  }
}

async function openSample(/** @type {string} */ id) {
  const at = `${HOME}films/${id}/`;
  const sample = await fetch(`${at}film.json`).then((r) => r.json());
  const text = await fetch(`${at}${sample.file}`).then((r) => r.text());
  Object.assign(sample, { at, spoken: [], id });
  state.voiceId = $('voice').value = sample.voice;
  state.speed = 1;
  $('speed').value = '1';
  if (!asked.has('look')) wear(sample.theme);
  await open({ name: sample.file, text, files: new Map(), base: at + sample.file }, sample);
}

/** A sample's recording, cut into its sentences, so an edit only has the new ones spoken. */
async function takeRecording() {
  const { sample, film: f } = state;
  if (!sample || sample.taken || !f) return;
  sample.taken = fetch(sample.at + sample.sound)
    .then((r) => r.arrayBuffer())
    .then((data) => new OfflineAudioContext(1, 1, 48000).decodeAudioData(data))
    .then((buffer) => {
      let at = 0;
      sample.spoken.forEach((/** @type {string} */ text, /** @type {number} */ i) => {
        if (text) sounds.set(soundKey(sample.voice, 1, text), { buffer, at, length: sample.lengths[i] });
        at += sample.lengths[i] + sample.pauses[i];
      });
      state.narrator?.recall();
    });
  await sample.taken;
}

// ───────────────────────────── Playing ─────────────────────────────

/** @type {AudioContext | null} */
let context = null;
async function play({ silent = false } = {}) {
  const n = state.narrator;
  if (!n) return;
  // Made during the press itself, which some browsers insist on.
  context ??= new AudioContext({ latencyHint: 'playback' });
  context.resume();
  n.silent = silent;
  if (!silent && state.sample && !state.sample.taken) await takeRecording().catch(() => {});
  if (n !== state.narrator) return;
  n.play(context);
  paint();
}

function toggle() {
  const n = state.narrator;
  if (n?.playing) n.pause();
  else play();
}

/** What the voice is doing, in words, or nothing when the film plays without it. */
function status() {
  const n = state.narrator;
  if (!n || n.silent) return '';
  if (voice.state === 'failed') return voice.problem ?? '';
  if (n.problem) return n.problem;
  if (!n.making) return '';
  if (voice.state === 'fetching') {
    const [done, total] = voice.fetched;
    return done ? `Getting the voice, ${Math.round(done / 1e6)} of ${Math.round(total / 1e6)} MB. Once only.` : 'Getting the voice.';
  }
  if (voice.state === 'opening') return 'Opening the voice.';
  return n.done < n.total ? `Spoken: ${n.done} of ${n.total} sentences` : '';
}

let painted = '';
function paint() {
  const n = state.narrator;
  if (!n) return;
  const t = n.time();
  stage.seek(t);
  const words = status();
  const look = [Math.round(t * 20), n.playing, n.waiting, n.done, words].join();
  if (look === painted) return;
  painted = look;
  $('clock').textContent = `${clock(t)} / ${clock(n.duration)}`;
  $('play').setAttribute('aria-label', n.playing ? 'Pause' : 'Play');
  $('play').classList.toggle('playing', n.playing);
  $('stage').classList.toggle('idle', !n.playing && t < 0.05);
  $('status').textContent = words;
  $('quiet').hidden = !(voice.state === 'failed' ? !n.playing : n.playing && n.waiting && voice.state !== 'ready');
  const line = $('timeline');
  line.setAttribute('aria-valuenow', String(Math.round(t)));
  line.setAttribute('aria-valuemax', String(Math.round(n.duration)));
  line.setAttribute('aria-valuetext', `${clock(t)}, ${chapterAt(t)?.title ?? ''}`);
  for (const el of line.children) {
    const a = Number(el.dataset.start), b = Number(el.dataset.end);
    el.style.setProperty('--played', String(Math.max(0, Math.min(1, (t - a) / (b - a)))));
  }
  mark(t);
}

const chapterAt = (/** @type {number} */ t) => state.plan?.chapters.findLast((c) => c.start <= t + 0.01);

function drawTimeline() {
  const plan = /** @type {import('../src/types').Plan} */ (state.plan);
  const line = $('timeline');
  line.replaceChildren(
    ...plan.chapters.map((c, i) => {
      const end = plan.chapters[i + 1]?.start ?? plan.duration;
      const start = i ? c.start : 0;
      const el = document.createElement('span');
      Object.assign(el.dataset, { start, end });
      el.style.flexGrow = String(end - start);
      el.style.setProperty('--colour', colourOf(plan.look, c.hue));
      return el;
    }),
  );
}

{
  const line = $('timeline');
  const timeAt = (/** @type {PointerEvent} */ e) => {
    const box = line.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * (state.plan?.duration ?? 0);
  };
  const tip = $('tip');
  const hint = (/** @type {PointerEvent} */ e) => {
    const t = timeAt(e);
    tip.hidden = false;
    tip.textContent = `${clock(t)}  ${chapterAt(t)?.title ?? ''}`;
    const box = line.getBoundingClientRect();
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(box.width - half, e.clientX - box.left))}px`;
  };
  line.addEventListener('pointerdown', (/** @type {PointerEvent} */ e) => {
    line.setPointerCapture(e.pointerId);
    state.narrator?.seek(timeAt(e));
  });
  line.addEventListener('pointermove', (/** @type {PointerEvent} */ e) => {
    hint(e);
    if (line.hasPointerCapture(e.pointerId)) state.narrator?.seek(timeAt(e));
  });
  line.addEventListener('pointerleave', () => (tip.hidden = true));
  line.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
    const step = { ArrowLeft: -5, ArrowRight: 5, ArrowDown: -5, ArrowUp: 5, Home: -1e9, End: 1e9 }[e.key];
    if (!step || !state.narrator) return;
    e.preventDefault();
    state.narrator.seek(state.narrator.time() + step);
  });
}

function frame() {
  if (state.narrator?.playing) paint();
  requestAnimationFrame(frame);
}

// ───────────────────────────── The words ─────────────────────────────

/** Which lines of the file are being read, drawn behind the text they are in. */
let marked = '';
function mark(/** @type {number} */ t) {
  const { film: f, timeline } = state;
  if (!f || !timeline) return;
  const cue = timeline.cues.findLast((c) => c.start <= t + 0.05);
  const block = f.doc.blocks.find((b) => b.id === cue?.blockId);
  const key = block && f.source.text === $('text').value ? block.lines.join() : '';
  if (key === marked) return;
  marked = key;
  mirror(key ? /** @type {[number, number]} */ (block?.lines) : undefined);
}

function mirror(/** @type {[number, number] | undefined} */ lines) {
  const under = $('under');
  const text = $('text').value;
  if (!lines) return void (under.textContent = '');
  const all = text.split('\n');
  const before = all.slice(0, lines[0]).join('\n') + (lines[0] ? '\n' : '');
  const here = document.createElement('mark');
  here.textContent = all.slice(...lines).join('\n').trimEnd() || ' ';
  under.replaceChildren(before, here);
  const box = $('text');
  under.style.width = `${box.clientWidth}px`;
  if (document.activeElement !== box) {
    const top = here.offsetTop, bottom = top + here.offsetHeight;
    if (top < box.scrollTop + 20 || bottom > box.scrollTop + box.clientHeight - 20) box.scrollTop = top - box.clientHeight / 3;
  }
  under.style.transform = `translateY(${-box.scrollTop}px)`;
}

let typing = 0;
$('text').addEventListener('scroll', () => ($('under').style.transform = `translateY(${-$('text').scrollTop}px)`));
$('text').addEventListener('input', () => {
  mirror();
  marked = '';
  clearTimeout(typing);
  typing = window.setTimeout(async () => {
    const text = $('text').value;
    const own = state.source && (state.sample ? { ...state.source } : state.source);
    if (!own || !text.trim()) return;
    state.source = { ...own, text };
    try {
      if (state.sample) await takeRecording();
      await show();
      if (state.sample && text !== '') document.body.classList.add('own');
    } catch (err) {
      note(/** @type {Error} */ (err).message, true);
    }
  }, 500);
});
/** A press on a line goes to where it is read. */
$('text').addEventListener('click', () => {
  const box = $('text');
  if (box.selectionStart !== box.selectionEnd || state.source?.text !== box.value || !state.film || !state.timeline) return;
  const line = box.value.slice(0, box.selectionStart).split('\n').length - 1;
  const block = state.film.doc.blocks.find((b) => b.lines[0] <= line && line < b.lines[1]);
  const cues = state.timeline.cues.filter((c) => c.blockId === block?.id);
  if (!cues.length || state.narrator?.playing) return;
  state.narrator?.seek(cues.at(-1)?.end ?? 0);
});

function drawChapters() {
  const { film: f } = state;
  if (!f) return;
  const list = $('chapters');
  list.replaceChildren(
    ...f.sections.map((s) => {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = !s.omitted;
      box.onchange = () => {
        const name = s.title.trim().toLowerCase();
        box.checked ? state.omit.delete(name) : state.omit.add(name);
        show().catch((err) => {
          state.omit.delete(name);
          box.checked = true;
          note(err.message, true);
        });
      };
      label.append(box, s.title);
      return label;
    }),
  );
  $('chapters-row').hidden = f.sections.length < 2;
}

/** One line under the film. A problem stays until something else is opened. */
function note(/** @type {string} */ words, bad = false) {
  const el = $('note');
  el.textContent = words;
  el.classList.toggle('bad', bad);
  el.hidden = !words;
}

function wear(/** @type {string | null} */ theme) {
  if (!theme || !THEMES.includes(theme)) return;
  state.theme = theme;
  /** @type {any} */ (document.querySelector(`[value="${theme}"]`)).checked = true;
}

// ───────────────────────────── Controls ─────────────────────────────

for (const id of THEMES) {
  const label = document.createElement('label');
  label.innerHTML = `<input type="radio" name="theme" value="${id}"><img src="${HOME}themes/${id}/preview.jpg" alt="" width="160" height="90"><span></span>`;
  /** @type {any} */ (label.lastElementChild).textContent = id[0].toUpperCase() + id.slice(1);
  const input = /** @type {HTMLInputElement} */ (label.firstElementChild);
  input.checked = id === state.theme;
  input.onchange = () => {
    state.theme = id;
    show({ retime: true });
  };
  $('themes').append(label);
}
$('voice').append(...Object.entries(VOICES).map(([id, name]) => new Option(name, id)));
$('voice').onchange = () => recast({ voiceId: $('voice').value });
$('speed').onchange = () => recast({ speed: Number($('speed').value) });
function recast(/** @type {any} */ change) {
  Object.assign(state, change);
  show({ retime: true });
}

$('play').onclick = toggle;
$('poster-play').onclick = () => play();
$('stage').addEventListener('click', (/** @type {MouseEvent} */ e) => e.target !== $('poster-play') && state.narrator && !$('stage').classList.contains('idle') && toggle());
$('quiet').onclick = () => {
  const n = state.narrator;
  n?.pause();
  play({ silent: true });
};
$('full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : $('theatre').requestFullscreen());
document.addEventListener('keydown', (e) => {
  const el = /** @type {HTMLElement} */ (e.target);
  if (e.key !== ' ' || e.ctrlKey || /^(TEXTAREA|INPUT|SELECT|BUTTON|A)$/.test(el.tagName) || document.querySelector('dialog[open]')) return;
  e.preventDefault();
  toggle();
});

$('open').onclick = () => $('file').click();
$('file').onchange = () => {
  const files = new Map([...$('file').files].map((/** @type {File} */ f) => [f.name, f]));
  $('file').value = '';
  if (files.size) openFiles(files);
};
$('address').onsubmit = (/** @type {Event} */ e) => {
  e.preventDefault();
  const said = $('from').value.trim();
  if (said) openAddress(said);
};
for (const b of document.querySelectorAll('[data-sample]')) /** @type {HTMLElement} */ (b).onclick = () => openSample(/** @type {any} */ (b).dataset.sample).then(() => scrollTo({ top: 0 }));

let over = 0;
addEventListener('dragenter', (e) => {
  if (![...(e.dataTransfer?.types ?? [])].includes('Files')) return;
  e.preventDefault();
  over++;
  document.body.classList.add('dropping');
});
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('dragleave', () => (over = Math.max(0, over - 1)) || document.body.classList.remove('dropping'));
addEventListener('drop', async (e) => {
  if (!e.dataTransfer?.files.length && !e.dataTransfer?.items.length) return;
  const files = [...e.dataTransfer.items].some((i) => i.kind === 'file');
  over = 0;
  document.body.classList.remove('dropping');
  if (!files) return;
  e.preventDefault();
  openFiles(await dropped(e.dataTransfer));
});

$('save').onclick = async () => {
  state.narrator?.pause();
  const { openSave } = await import('./save.js');
  openSave({ film: state.film, narrator: state.narrator, voice, theme: { id: state.theme, ramp: themes[state.theme].ramp }, home: HOME, takeRecording });
};

voice.addEventListener('change', paint);
requestAnimationFrame(frame);

if (asked.has('look')) wear(asked.get('look'));
const from = asked.get('from');
if (from) {
  $('from').value = from;
  openAddress(from);
} else openSample(asked.get('film')?.replace(/[^a-z-]/g, '') || 'spring').catch((err) => note(err.message, true));

/** @type {any} */ (globalThis).rhapsodeApp = { state, voice, show, play };

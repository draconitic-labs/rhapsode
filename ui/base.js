// @ts-check
/**
 * What every part of the studio shares: talking to the server, the settings, the list of voice
 * engines, jobs as they change and the line at the foot that shows them, moving between the four
 * views, and hearing a voice.
 */

export const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

export async function api(url, body) {
  const res = await fetch(url, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

/**
 * Makes an element. `props` are set as properties, except `class`, `data-*`, `aria-*` and other
 * names with a hyphen, which are set as attributes.
 * @param {string} tag
 * @param {Record<string, any>} [props]
 * @param {...(Node | string | null | undefined | false)} children
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name === 'class' || name === 'for' || name === 'role' || name.includes('-')) node.setAttribute(name === 'class' ? 'class' : name, String(value));
    else node[name] = value;
  }
  for (const child of children) if (child) node.append(child);
  return node;
}

export function clock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
}

export const number = new Intl.NumberFormat('en-GB');
export const plural = (n, one, many = one + 's') => `${number.format(n)} ${n === 1 ? one : many}`;
/** A path with the home folder written as ~. */
export const tilde = (p) => String(p).replace(/^\/home\/[^/]+/, '~');

export function when(ms) {
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('en-GB', d.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

export function size(bytes) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} kB`;
}

// ───────────────────────────── Settings ─────────────────────────────

/**
 * The settings as the server holds them, with their defaults, the colour ramps, the themes that
 * can be chosen, what went wrong with the chosen theme or with a folder that is not a usable
 * theme, and the folders the user may want to open.
 * @type {{
 *   settings: any, defaults: any,
 *   ramps: Record<string, { name: string, from: number, span: number, chroma: number, light: number }>,
 *   themes: { id: string, name: string, tagline: string, description: string, author: string, own: boolean, preview: string | null }[],
 *   theme: { id: string, problem: string | null, unread: { id: string, reason: string }[] } | null,
 *   folders: Record<string, string>,
 * }}
 */
export const store = { settings: null, defaults: null, ramps: {}, themes: [], theme: null, folders: {} };

/** @type {Set<(changed: string[]) => void>} */
const settingsListeners = new Set();
/** Runs `fn` whenever the settings have been loaded or changed, with the names that changed. */
export const onSettings = (fn) => settingsListeners.add(fn);

function took(data, changed) {
  Object.assign(store, data);
  paintRamp();
  for (const fn of settingsListeners) fn(changed);
}

export const loadSettings = async () => took(await api('/api/settings'), []);
/** @param {Record<string, unknown>} changes Such as `{ "look.size": 1.1 }`. */
export const saveSettings = async (changes) => took(await api('/api/settings', changes), Object.keys(changes));
export const setting = (name) => name.split('.').reduce((v, key) => v?.[key], store.settings);

/** The colour at position h (0 to 1) of the ramp the user chose, or of another ramp. */
export function hueColour(h, alpha = 1, ramp = store.ramps[store.settings?.look.ramp]) {
  const r = ramp ?? { from: 222, span: 216, chroma: 0.105, light: 0.84 };
  return `oklch(${r.light} ${r.chroma} ${r.from + r.span * h} / ${alpha})`;
}

/** A gradient along a ramp. Several stops keep each step of hue short, so it runs the right way round. */
export const rampGradient = (direction, ramp) => `linear-gradient(in oklch ${direction}, ${Array.from({ length: 7 }, (_, i) => hueColour(i / 6, 1, ramp)).join(', ')})`;

/** The studio uses the same colours as the stage: they are set here, on the page. */
function paintRamp() {
  const r = store.ramps[store.settings.look.ramp];
  if (!r) return;
  const root = document.documentElement.style;
  for (const name of ['from', 'span', 'chroma', 'light']) root.setProperty('--' + name, String(r[name]));
  root.setProperty('--ramp', rampGradient('to right', r));
  root.setProperty('--ramp-down', rampGradient('to bottom', r));
}

// ───────────────────────────── Voice engines ─────────────────────────────

/**
 * `auto` is the engine “Automatic” stands for now, with the better ones that cannot run and why.
 * @type {{ default: { engine: string, asked: string, voice: string, speed: number }, auto: { engine: string | null, voice: string, passedOver: { name: string, reason: string }[], problem?: string }, folder: string, engines: any[] } | null}
 */
export let engines = null;
/** @type {Set<() => void>} */
const engineListeners = new Set();
export const onEngines = (fn) => engineListeners.add(fn);
export async function loadEngines() {
  engines = await api('/api/engines');
  for (const fn of engineListeners) fn();
  return engines;
}

/** The voice last chosen in the studio, kept by this window. */
export const remembered = () => {
  try {
    return JSON.parse(localStorage.getItem('rhapsode.voice') ?? '{}');
  } catch {
    return {};
  }
};
export const remember = (choice) => localStorage.setItem('rhapsode.voice', JSON.stringify(choice));

/** The engine an id stands for; `auto` stands for the best that can run. */
export const engineOf = (id) => engines?.engines.find((e) => e.id === (id === 'auto' ? engines?.auto.engine : id));

/**
 * The engine, voice and pace a new video starts with: the last choice, else the settings. `id` is
 * what was asked for, which may be `auto`; `engine` is the engine that will speak.
 */
export function usualVoice() {
  const saved = remembered();
  const known = (id) => id === 'auto' || engines?.engines.some((e) => e.id === id);
  const id = known(saved.engine) ? saved.engine : known(engines?.default.asked) ? engines?.default.asked : 'auto';
  const engine = engineOf(id);
  const wanted = id === saved.engine ? saved.voice : engines?.default.voice;
  const voice = engine?.voices.find((v) => v.id === wanted) ?? engine?.voices.find((v) => v.id === engine.defaultVoice) ?? engine?.voices[0];
  return { id, engine, voice, speed: Number(saved.speed ?? engines?.default.speed ?? 1) };
}

/** Fills a list of engines, Automatic first. */
export function fillEngines(/** @type {HTMLSelectElement} */ select, wanted) {
  const best = engineOf('auto');
  select.replaceChildren(new Option(best ? `Automatic (${best.name})` : 'Automatic', 'auto'));
  for (const e of engines?.engines ?? []) select.add(new Option(e.status.ok ? e.name : `${e.name} (not ready)`, e.id));
  select.value = wanted;
  if (select.selectedIndex === -1) select.value = 'auto';
}

/** Fills a list of the voices of the engine chosen. Automatic speaks with that engine's own first voice. */
export function fillVoiceList(/** @type {HTMLSelectElement} */ select, id, wanted) {
  const engine = engineOf(id);
  select.replaceChildren();
  for (const v of engine?.voices ?? []) select.add(new Option(v.name, v.id));
  if (!engine?.voices.length) select.add(new Option(engine?.kind === 'http-openai' ? 'Set by the server' : 'No voices found', ''));
  const pick = [wanted, id === 'auto' ? engines?.auto.voice : null, engine?.defaultVoice].find((v) => v && engine?.voices.some((x) => x.id === v));
  if (pick) select.value = pick;
}

// ───────────────────────────── Jobs ─────────────────────────────

/** Every job this window has heard of, by id. @type {Map<string, any>} */
export const jobs = new Map();
/** @type {Set<(job: any) => void>} */
const jobListeners = new Set();
export const onJob = (fn) => jobListeners.add(fn);
export const isBusy = (job) => job.status === 'queued' || job.status === 'running';

function heard(job) {
  // Only a job that ends while it is being watched is announced; the list is read again at times.
  const news = job.status === 'done' && jobs.get(job.id)?.status !== 'done';
  if (job.status === 'dismissed') jobs.delete(job.id);
  else jobs.set(job.id, job);
  for (const fn of jobListeners) fn(job);
  const waiting = [...jobs.values()].filter(isBusy).length;
  $('nav-jobs').hidden = !waiting;
  $('nav-jobs').textContent = String(waiting);
  if (news && job.kind !== 'voice' && job.finishedAt > opened) ended = job;
  if (job.status === 'dismissed' && job.id === ended?.id) ended = null;
  paintFoot();
}

/** Jobs not yet finished, in the order they will run. */
export const inOrder = () => [...jobs.values()].filter(isBusy).sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running') || a.order - b.order);

/** The job the foot says has ended, until it is hidden. @type {any} */
let ended = null;
function paintFoot() {
  const [first, ...others] = inOrder();
  $('job').hidden = !first;
  if (first) {
    const p = progressOf(first);
    $('job-title').textContent = first.title;
    $('job-text').textContent = [p.step, p.text, p.left].filter(Boolean).join('. ') + '.';
    $('job-bar').style.width = `${p.whole * 100}%`;
    $('job-more').textContent = others.length ? `${others.length} more waiting` : '';
  }
  $('result').hidden = !ended;
  if (ended) {
    const r = ended.result;
    $('result-text').replaceChildren(el('b', { textContent: `${r.video ? 'Video' : 'Audio'} ready, ${clock(r.duration)} long${r.voiced ? '' : ', without narration'}.` }), el('span', { textContent: tilde(r.video ?? r.audio) }));
  }
  $('foot').hidden = !first && !ended;
}
const opened = Date.now();
const made = () => ended?.result?.video ?? ended?.result?.audio;
$('cancel').addEventListener('click', () => inOrder()[0] && api(`/api/jobs/${inOrder()[0].id}/cancel`, {}));
$('result-play').addEventListener('click', () => made() && api('/api/reveal', { path: made(), open: true }).catch(() => {}));
$('reveal').addEventListener('click', () => made() && api('/api/reveal', { path: made() }).catch(() => {}));
$('result-close').addEventListener('click', () => {
  ended = null;
  paintFoot();
});
// The time left is worked out again while nothing new is heard.
setInterval(() => !$('job').hidden && paintFoot(), 5000);

export async function loadJobs() {
  for (const job of await api('/api/jobs')) heard(job);
}

// Closing the window ends the program, and with it whatever is being made, so the browser asks first.
window.addEventListener('beforeunload', (event) => {
  if (![...jobs.values()].some(isBusy)) return;
  event.preventDefault();
  // Older browsers ask only when this is set to something.
  event.returnValue = true;
});

const events = new EventSource('/api/events');
events.addEventListener('job', (e) => heard(JSON.parse(/** @type {MessageEvent} */ (e).data)));

export const STAGE = { waiting: 'Waiting', voice: 'Narrating', loudness: 'Levelling the audio', frames: 'Drawing frames', encode: 'Encoding' };
const UNIT = { voice: 'sentences', frames: 'frames' };

/** A length of time in words, for how long something has taken or will take. */
export function span(seconds) {
  if (seconds < 90) return `${Math.max(1, Math.round(seconds / 5) * 5)} s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  return `${Math.floor(seconds / 3600)} h ${Math.round((seconds % 3600) / 60)} min`;
}

/**
 * A job's progress: which step, what it is doing, how long the step may still take (once there is
 * enough of it to judge by), the share of the step done, and of the whole job. A step counts for
 * the whole job as much as it usually takes.
 */
export function progressOf(job) {
  const WEIGHT = { voice: 6, loudness: 0.3, frames: 6, encode: 1.5 };
  const { stage, done, total, at, from = 0 } = job.progress;
  if (job.status === 'queued') return { step: '', text: 'Waiting', left: '', share: 0, whole: 0 };
  const steps = job.steps ?? [];
  const i = steps.indexOf(stage);
  const share = total ? done / total : 0;
  const running = (Date.now() - at) / 1000;
  const left = running > 4 && done > from && done < total ? `About ${span(((total - done) * running) / (done - from))} left in this step` : '';
  const weight = (list) => list.reduce((sum, s) => sum + (WEIGHT[s] ?? 1), 0);
  const whole = i === -1 ? 0 : (weight(steps.slice(0, i)) + share * (WEIGHT[stage] ?? 1)) / weight(steps);
  const counted = total > 1 ? (UNIT[stage] ? `, ${number.format(done)} of ${number.format(total)} ${UNIT[stage]}` : `, ${Math.floor(share * 100)}%`) : '';
  return { step: i === -1 ? '' : `Step ${i + 1} of ${steps.length}`, text: `${STAGE[stage] ?? stage}${counted}`, left, share, whole };
}

// ───────────────────────────── Views ─────────────────────────────

const VIEWS = ['library', 'studio', 'voices', 'videos'];
/** @type {Record<string, () => void>} */
const arrivals = {};
/** @type {Record<string, () => void>} */
const departures = {};
let current = 'library';

/** Runs `fn` each time a view is shown, and `leave` each time it is left. */
export function onView(view, fn, leave) {
  arrivals[view] = fn;
  if (leave) departures[view] = leave;
}

export function show(view) {
  if (view !== current) departures[current]?.();
  current = view;
  for (const v of VIEWS) $(v).hidden = v !== view;
  for (const b of $('nav').querySelectorAll('button')) b.setAttribute('aria-current', String(b.dataset.go === view));
  arrivals[view]?.();
}

/** Goes to one of the views that has an address of its own. */
export function go(view) {
  history.replaceState(null, '', view === 'library' ? location.pathname : `#${view}`);
  show(view);
}

$('nav').addEventListener('click', (e) => {
  const button = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest('button[data-go]'));
  if (button) go(/** @type {string} */ (button.dataset.go));
});

// ───────────────────────────── Hearing a voice ─────────────────────────────

const sampleAudio = new Audio();
/** @type {HTMLElement | null} */
let speaking = null;

function quiet() {
  sampleAudio.pause();
  if (speaking) {
    speaking.textContent = speaking.dataset.label ?? '';
    speaking.classList.remove('busy');
    speaking.style.minWidth = '';
  }
  speaking = null;
}
sampleAudio.addEventListener('ended', quiet);

/**
 * Speaks a piece of text with an engine and plays it. The button that asked shows what is
 * happening and stops the sound when pressed again.
 * @param {HTMLElement} button
 * @param {{ engine: string, voice: string, speed: number, text: string }} what
 * @returns {Promise<{ seconds: number, tookSec: number, cached: boolean } | null>} Null when this press stopped the sound.
 */
export async function hear(button, what) {
  if (speaking === button) {
    quiet();
    return null;
  }
  quiet();
  speaking = button;
  button.dataset.label = button.dataset.label ?? button.textContent ?? '';
  // The button keeps its width while its words change, so nothing beside it moves.
  button.style.minWidth = `${button.offsetWidth}px`;
  button.classList.add('busy');
  button.textContent = 'Speaking';
  try {
    const said = await api('/api/sample', what);
    if (speaking !== button) return said;
    button.textContent = 'Stop';
    sampleAudio.src = said.url;
    await sampleAudio.play();
    return said;
  } catch (err) {
    quiet();
    throw err;
  }
}

// ───────────────────────────── Folders ─────────────────────────────

/**
 * Fills every `.where[data-folder]` with a folder setting: its path, a way to change it, and a
 * button that opens it in the file manager.
 */
function paintFolders() {
  for (const box of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.where[data-folder]'))) {
    if (box.dataset.editing) continue;
    const name = /** @type {string} */ (box.dataset.folder);
    const path = el('span', { class: 'path', textContent: tilde(setting(name) ?? '') });
    const change = el('button', { class: 'quiet-button', type: 'button', textContent: 'Change' });
    const open = el('button', { class: 'quiet-button', type: 'button', textContent: 'Open' });
    open.addEventListener('click', () => api('/api/reveal', { place: 'videos' }).catch(() => {}));
    change.addEventListener('click', () => {
      box.dataset.editing = '1';
      const input = /** @type {HTMLInputElement} */ (el('input', { type: 'text', value: tilde(setting(name) ?? ''), spellcheck: false }));
      const save = el('button', { class: 'button', type: 'button', textContent: 'Save' });
      const cancel = el('button', { class: 'quiet-button', type: 'button', textContent: 'Cancel' });
      const problem = el('p', { class: 'problem', hidden: true });
      const done = () => {
        delete box.dataset.editing;
        paintFolders();
      };
      const commit = () =>
        saveSettings({ [name]: input.value })
          .then(done)
          .catch((err) => {
            problem.hidden = false;
            problem.textContent = err.message;
          });
      save.addEventListener('click', commit);
      cancel.addEventListener('click', done);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') done();
      });
      box.replaceChildren(input, save, cancel, problem);
      input.focus();
    });
    box.replaceChildren(path, change, open);
  }
}
onSettings(paintFolders);

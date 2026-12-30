// @ts-check
/**
 * The studio: one document. The preview is the same player page the exporter photographs, shown
 * in an iframe and driven by `seek(t)`. At its left is the script (script.js), under everything
 * the timeline (score.js), and at its right the settings: the voice, for this document, then
 * reading, look and output, for every video.
 */
import { $, api, clock, el, engineOf, engines, fillEngines, fillVoiceList, go, hear, isBusy, jobs, loadEngines, loadJobs, onEngines, onJob, onSettings, onView, plural, rampGradient, remember, remembered, saveSettings, setting, store, tilde, usualVoice } from './base.js';
import { say, setOpener } from './library.js';
import { KINDS, indexAt, moveTo, setReady, setScore } from './score.js';
import { isSentence, markLine, rewordLine, setScript, skipLine } from './script.js';

/** @type {any} */ let doc = null; // summary from the server
/** @type {any} */ let plan = null;
/** @type {{ id: string, blockId: string, kind: string, display: string, spoken: string, written?: string, start: number, end: number }[]} */
let lines = [];
/** @type {any} */ let stage = null; // the player's API inside the iframe
/** @type {any} */ let job = null;

const audio = /** @type {HTMLAudioElement} */ ($('audio'));
const frame = /** @type {HTMLIFrameElement} */ ($('stage'));

let time = 0;
let playing = false;
/** True while the preview rests on its opening picture, before anything has been played or scrubbed. */
let poster = false;
let clockStart = 0; // performance.now() when silent playback started, less the time already played

function problem(message) {
  $('problem').hidden = !message;
  $('problem').textContent = message ?? '';
}

/** Whether a document is open, and which. */
export const openNow = () => doc;

const tab = /** @type {HTMLButtonElement} */ ($('nav').querySelector('[data-go="studio"]'));

export async function openDocument(path) {
  let next;
  // A file with thousands of formulas takes a while the first time, and this is where it will appear.
  const slow = setTimeout(() => {
    tab.querySelector('span').textContent = 'Opening…';
    tab.classList.add('opening');
  }, 250);
  try {
    next = await api('/api/open', { path, remember: true });
  } catch (err) {
    go('library');
    say(err.message, true);
    return;
  } finally {
    clearTimeout(slow);
    tab.querySelector('span').textContent = 'Studio';
    tab.classList.remove('opening');
  }
  expand(false);
  shotsVisible(false);
  doc = next;
  time = 0;
  job = null;
  redrawAfterJob = false;
  plan = null;
  stage = null;
  setReady(null);
  problem('');
  tab.title = doc.title;
  go('studio');
  await Promise.all([loadDocument(), loadEngines()]);
  await loadJobs();
  const mine = [...jobs.values()].filter((j) => j.key === doc.key).pop();
  if (mine && isBusy(mine)) showJob(mine);
}
setOpener(openDocument);

/** With nothing open, the studio opens the document opened last; with none, the library says how one is opened. */
export async function openLast() {
  const recent = await api('/api/recent').catch(() => []);
  if (recent[0]) return openDocument(recent[0].path);
  go('library');
  say('Press a document’s name to open it in the studio.');
}
// The button stays where it is until the document has opened, so nothing half-drawn is shown.
tab.addEventListener('click', (e) => {
  if (doc) return;
  e.stopPropagation();
  openLast();
});

/**
 * Reads the open document again, with the settings as they are now, and redraws it. The
 * position in the video is kept.
 * @param {any} [summary] The server's answer, when a request has already returned one.
 */
async function reopen(summary) {
  if (!doc) return;
  pause();
  try {
    doc = summary ?? (await api('/api/open', { path: doc.path }));
  } catch (err) {
    problem(err.message);
    return;
  }
  await loadDocument();
}

/** Counts the times the document has been drawn. Only the latest one may finish. */
let drawing = 0;
let redrawAfterJob = false;

/** Fetches the plan and script of the open document and redraws everything that shows them. */
async function loadDocument() {
  const key = doc.key;
  const mine = ++drawing;
  // The frame says which drawing was asked for and which is on show, for tools that wait on it.
  $('frame').dataset.asked = String(mine);
  const [nextPlan, script] = await Promise.all([api(`/api/doc/${key}/plan`), api(`/api/doc/${key}/script`)]);
  if (doc?.key !== key || mine !== drawing) return;
  plan = nextPlan;
  const cue = new Map(script.cues.map((c) => [c.utteranceId, c]));
  lines = script.utterances.filter((u) => cue.has(u.id)).map((u) => ({ id: u.id, blockId: u.blockId, kind: u.kind, display: u.display, spoken: u.spoken, written: u.written, start: cue.get(u.id).start, end: cue.get(u.id).end }));

  if (!$('studio').hidden) document.title = doc.title;
  $('title').textContent = doc.title;
  $('title').title = tilde(doc.path);
  const b = doc.blocks;
  $('facts').textContent = [plural(doc.words, 'word'), b.math && plural(b.math, 'equation'), b.figure && plural(b.figure, 'figure'), b.table && plural(b.table, 'table'), b.code && plural(b.code, 'code block')].filter(Boolean).join(', ');
  $('total').textContent = clock(plan.duration);
  $('score').setAttribute('aria-valuemax', String(Math.round(plan.duration)));

  time = Math.min(time, plan.duration);
  setScore(plan, lines, seek);
  buildShots();
  setScript(doc, plan, lines, { seek, own: saveOwn, hear: (button, text) => hear(button, { ...voiceChoice(), text }).catch((err) => problem(err.message)) });
  renderNarrationState();
  askReady();
  // Rest on the title once it has arrived, not on the black frame the video opens with.
  if (time === 0) {
    time = Math.min(1.8, plan.duration);
    poster = true;
  }

  // The preview: the player page, loaded fresh so it measures the new plan.
  stage = null;
  await new Promise((resolve) => {
    frame.onload = resolve;
    frame.src = `/player/?plan=${encodeURIComponent(`/api/doc/${key}/plan`)}&v=${Date.now()}`;
  });
  if (mine !== drawing) return;
  const player = /** @type {any} */ (frame.contentWindow).rhapsode;
  await player.ready;
  if (doc?.key !== key || mine !== drawing) return;
  stage = player;

  if (plan.audio) {
    if (!audio.src.endsWith(plan.audio)) audio.src = plan.audio;
  } else audio.removeAttribute('src');
  fitFrame();
  draw(true);
  $('frame').dataset.drawn = String(mine);
}

function renderNarrationState() {
  if (!doc) return;
  const unused = doc.rewordedUnused ? ` ${doc.rewordedUnused === 1 ? 'One earlier rewording is' : `${doc.rewordedUnused} earlier rewordings are`} not used, because the file has changed there.` : '';
  const left = doc.dropped.length ? ` ${plural(doc.dropped.length, 'block')} left out.` : '';
  const changed = (doc.reworded ? ` ${plural(doc.reworded, 'sentence')} reworded.` : '') + left + unused;
  if (doc.mode === 'voiced' && doc.engine) {
    const engine = engines?.engines.find((e) => e.id === doc.engine.id);
    const voice = engine?.voices.find((v) => v.id === doc.engine.voice)?.name ?? doc.engine.voice;
    $('narration').textContent = `Narrated by ${engine?.name ?? doc.engine.id}, ${voice}.${changed}`;
  } else $('narration').textContent = `Estimated timing${changed}`;
  const warning = doc.warnings?.length ? doc.warnings.join('\n') : '';
  if (warning && !job) problem(warning);
}

/** Saves this document's own choices and redraws it. */
async function saveOwn(changes) {
  try {
    await reopen(await api(`/api/doc/${doc.key}/own`, changes));
  } catch (err) {
    problem(err.message);
  }
}

// ───────────────────────────── Preview and transport ─────────────────────────────

function fitFrame() {
  const box = $('frame');
  box.style.setProperty('--k', String(box.clientWidth / (plan?.stage.width ?? 1920)));
}

let lastLine = -2;

function draw(force = false) {
  if (!plan) return;
  stage?.seek(time);
  moveTo(time, playing);
  $('now').textContent = clock(time);
  $('score').setAttribute('aria-valuenow', String(Math.round(time)));
  $('score').setAttribute('aria-valuetext', `${clock(time)} of ${clock(plan.duration)}`);

  const line = indexAt(lines, time);
  if (!force && line === lastLine) return;
  lastLine = line;
  const current = lines[line];
  const speech = current?.kind === 'speech';
  const saying = $('saying');
  saying.textContent = !current ? '' : speech ? current.display : `${current.display || 'A pause'}, shown for ${plural(Math.max(1, Math.round(current.end - current.start)), 'second')} without speech.`;
  saying.classList.toggle('hold', Boolean(current && !speech));
  // What is said is shown apart only where it differs from what is written.
  const plain = (s) => s.replace(/[\s.,;:!?“”"'’()]+/g, ' ').trim().toLowerCase();
  const differs = speech && plain(current.spoken) !== plain(current.display);
  $('said').hidden = !differs;
  if (differs) $('said').replaceChildren(el('b', { textContent: 'Said as' }), current.spoken);
  const own = isSentence(line);
  /** @type {HTMLButtonElement} */ ($('reword-now')).disabled = !own || !speech;
  /** @type {HTMLButtonElement} */ ($('skip-now')).disabled = !own;
  markLine(line, playing);
  markShot();
}

function seek(t) {
  if (!plan) return;
  poster = false;
  time = Math.max(0, Math.min(t, plan.duration));
  if (plan.audio) audio.currentTime = Math.min(time, Math.max(0, (audio.duration || plan.duration) - 0.05));
  clockStart = performance.now() - time * 1000;
  draw();
}

function tick() {
  if (!playing) return;
  time = plan.audio && !audio.paused ? audio.currentTime : (performance.now() - clockStart) / 1000;
  // The video runs a little past the last word; a silent clock carries the tail.
  if (plan.audio && audio.ended) time = Math.max(time, (performance.now() - clockStart) / 1000);
  if (time >= plan.duration) {
    time = plan.duration;
    pause();
  }
  draw();
  if (playing) requestAnimationFrame(tick);
}

function play() {
  if (!plan || playing) return;
  if (poster || time >= plan.duration - 0.05) seek(0);
  playing = true;
  clockStart = performance.now() - time * 1000;
  if (plan.audio) audio.play().catch(() => {});
  $('play').classList.add('on');
  $('play').setAttribute('aria-label', 'Pause');
  requestAnimationFrame(tick);
}

function pause() {
  playing = false;
  audio.pause();
  $('play').classList.remove('on');
  $('play').setAttribute('aria-label', 'Play');
}

export const togglePlay = () => (playing ? pause() : play());
/** Goes to the sentence before or after; a press soon after one has begun goes to the one before it. */
export function step(by) {
  const at = indexAt(lines, time);
  const to = by > 0 ? at + 1 : time - (lines[at]?.start ?? 0) > 1.2 ? at : at - 1;
  const line = lines[Math.max(0, Math.min(lines.length - 1, to))];
  if (line) seek(line.start + 0.01);
}

$('play').addEventListener('click', togglePlay);
$('back').addEventListener('click', () => step(-1));
$('on').addEventListener('click', () => step(1));
$('reword-now').addEventListener('click', () => {
  shotsVisible(false);
  rewordLine(indexAt(lines, time));
});
$('to-check').addEventListener('click', () => shotsVisible(false), true);
$('skip-now').addEventListener('click', () => skipLine(indexAt(lines, time)));

// Space plays and pauses anywhere in the studio but in a field or on a button; Ctrl F finds in the script.
document.addEventListener('keydown', (e) => {
  if ($('studio').hidden || document.querySelector('dialog[open]')) return;
  const target = /** @type {HTMLElement} */ (e.target);
  if (e.key === 'Escape' && $('studio').classList.contains('expanded')) expand(false);
  else if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey && !target.matches('input, select, textarea')) expand(!$('studio').classList.contains('expanded'));
  else if (e.key === ' ' && !target.matches('input, select, textarea, button, [role="tab"]')) {
    e.preventDefault();
    togglePlay();
  } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.ctrlKey && !e.altKey && !e.defaultPrevented && !target.matches('input, select, textarea, [role="tab"]')) {
    // The timeline has its own keys; from anywhere else the arrows do the same.
    e.preventDefault();
    if (e.shiftKey) step(e.key === 'ArrowRight' ? 1 : -1);
    else seek(time + (e.key === 'ArrowRight' ? 5 : -5));
  } else if (e.key.toLowerCase() === 'f' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    expand(false);
    shotsVisible(false);
    /** @type {HTMLInputElement} */ ($('script-find')).select();
  } else if (e.key === 'Escape' && $('side').classList.contains('open')) sideOpen(false);
});

new ResizeObserver(() => {
  if (!plan || $('studio').hidden) return;
  fitFrame();
  draw();
}).observe($('frame'));

function expand(yes) {
  $('studio').classList.toggle('expanded', yes);
  $('expand').setAttribute('aria-pressed', String(yes));
  $('expand').title = yes ? 'Restore workspace (Esc)' : 'Enlarge preview (F)';
  $('expand').setAttribute('aria-label', $('expand').title);
  if (yes) sideOpen(false);
  fitFrame();
}
$('expand').onclick = () => expand(!$('studio').classList.contains('expanded'));

function shotsVisible(yes) {
  $('show-script').setAttribute('aria-pressed', String(!yes));
  $('show-shots').setAttribute('aria-pressed', String(yes));
  $('script').hidden = $('copy-tools').hidden = yes;
  $('shot-panel').hidden = !yes;
  if (!yes) $('script').querySelector('li.here')?.scrollIntoView({ block: 'nearest' });
  markShot();
}
$('show-script').onclick = () => shotsVisible(false);
$('show-shots').onclick = () => shotsVisible(true);

const filter = /** @type {HTMLSelectElement} */ ($('shot-filter'));
function buildShots() {
  const byId = new Map(lines.map(line => [line.id, line]));
  const counts = new Map();
  const buttons = [];
  // In continuous mode keep visual blocks separately addressable.
  for (const scene of plan.scenes) {
    const groups = scene.kind === 'title' ? [[]] : plan.look.composition === 'scroll' ? scene.items.map(item => [item]) : [scene.items];
    for (const items of groups) {
      const anchor = items.find(i => !['paragraph', 'heading'].includes(i.kind)) ?? items[0];
      const kind = anchor?.kind ?? 'title';
      const first = items[0]?.parts[0]?.start ?? scene.start;
      const start = anchor?.parts[0]?.start ?? first;
      const end = items.at(-1)?.parts.at(-1)?.end ?? scene.end;
      const visual = kind === 'figure' || kind === 'diagram';
      const label = visual ? items[items.indexOf(anchor) + 1] : anchor;
      const title = byId.get(label?.parts[0]?.u)?.display || plan.chapters[scene.chapter].title;
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
      const button = el('button', { type: 'button', title, 'data-kind': kind, 'data-start': first,
        onclick: () => seek(start + Math.min((end - start) * 0.55, 1.5)) },
        el('time', { textContent: clock(start) }), el('b', { textContent: KINDS[kind] }), el('span', { textContent: title }));
      buttons.push(el('li', {}, button));
    }
  }
  $('shot-count').textContent = String(buttons.length);
  $('shot-list').replaceChildren(...buttons);
  const was = filter.value;
  filter.replaceChildren(new Option('All scenes', ''), ...[...counts].map(([kind,n]) => new Option(`${KINDS[kind]}  ·  ${n}`, kind)));
  filter.value = counts.has(was) ? was : '';
  filterShots();
}
function filterShots() {
  for (const row of $('shot-list').children) {
    /** @type {HTMLElement} */ (row).hidden = Boolean(filter.value && row.firstElementChild?.getAttribute('data-kind') !== filter.value);
  }
}
filter.onchange = filterShots;
function markShot() {
  if ($('shot-panel').hidden) return;
  const buttons = [...$('shot-list').querySelectorAll('button')];
  const now = buttons.findLast(b => Number(b.dataset.start) <= time) ?? buttons[0];
  const old = $('shot-list').querySelector('[aria-current]');
  if (old === now) return;
  old?.removeAttribute('aria-current');
  now?.setAttribute('aria-current', 'true');
  if (playing) now?.scrollIntoView({ block: 'nearest' });
}

// The tabs of the settings.
const tabs = /** @type {HTMLElement[]} */ ([...$('side').querySelectorAll('[role="tab"]')]);
function showTab(tab) {
  for (const t of tabs) {
    t.setAttribute('aria-selected', String(t === tab));
    t.tabIndex = t === tab ? 0 : -1;
    $(/** @type {string} */ (t.getAttribute('aria-controls'))).hidden = t !== tab;
  }
  if (tab.id === 'tab-output') loadMachine();
}
for (const [i, tab] of tabs.entries()) {
  tab.addEventListener('click', () => showTab(tab));
  tab.addEventListener('keydown', (e) => {
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    const to = tabs[(next + tabs.length) % tabs.length];
    showTab(to);
    to.focus();
  });
}
// In a narrow window the settings slide over the preview.
function sideOpen(yes) {
  $('side').classList.toggle('open', yes);
  $('side-open').setAttribute('aria-expanded', String(yes));
}
$('side-open').addEventListener('click', () => sideOpen(!$('side').classList.contains('open')));

// ───────────────────────────── The voice, and making things ─────────────────────────────

const engineSelect = /** @type {HTMLSelectElement} */ ($('engine'));
const voiceSelect = /** @type {HTMLSelectElement} */ ($('voice'));
const speed = /** @type {HTMLInputElement} */ ($('speed'));

const voiceChoice = () => ({ engine: engineSelect.value, voice: voiceSelect.value, speed: Number(speed.value) });

/** What follows from the choice of voice: why it is that one, whether it can run, how much of the document it has spoken. */
function voiceChanged() {
  const engine = engineOf(engineSelect.value);
  const auto = engineSelect.value === 'auto';
  const passed = engines?.auto.passedOver ?? [];
  $('engine-why').hidden = !auto;
  if (auto) $('engine-why').textContent = engine ? `The best voice that can run now.${passed.length ? ` Passed over: ${passed.map((p) => `${p.name} (${p.reason})`).join('; ')}.` : ''}` : `No engine can run. ${engines?.auto.problem ?? ''}`;
  const bad = engine && !engine.status.ok;
  $('engine-note').hidden = !bad;
  if (bad) $('engine-note').textContent = `${engine.name} cannot run yet. ${engine.status.reason}.`;
  const d = engines?.default;
  const usual = d && d.asked === engineSelect.value && Number(d.speed) === Number(speed.value) && (auto || !d.voice || d.voice === voiceSelect.value);
  /** @type {HTMLButtonElement} */ ($('use-default')).disabled = Boolean(usual) || !engine?.status.ok;
  $('use-note').textContent = usual ? 'New videos start with this voice.' : '';
  updateActions();
  askReady();
}

/**
 * Fills the engine, voice and pace: the last one chosen here, else what the settings mean. A
 * document narrated with a worse engine is not a reason to keep it: making it again narrates it
 * again.
 */
function paintEngines() {
  if (!engines) return;
  const { id, voice, speed: pace } = usualVoice();
  fillEngines(engineSelect, id);
  fillVoiceList(voiceSelect, engineSelect.value, voice?.id);
  speed.value = String(pace);
  $('speed-out').textContent = Number(speed.value).toFixed(2);
  renderNarrationState();
  voiceChanged();
}
onEngines(paintEngines);

function updateActions() {
  const busy = Boolean(job && isBusy(job));
  const engine = engineOf(engineSelect.value);
  const ready = Boolean(engine?.status.ok);
  for (const id of ['make', 'make-audio', 'narrate', 'hear']) /** @type {HTMLButtonElement} */ ($(id)).disabled = busy || !ready || !doc;
  /** @type {HTMLButtonElement} */ ($('draft')).disabled = busy || !doc;
  const same = doc?.mode === 'voiced' && doc.engine?.id === engine?.id && doc.engine?.voice === voiceSelect.value && Number(doc.engine?.speed) === Number(speed.value);
  $('narrate').textContent = doc?.mode === 'voiced' && !same ? 'Narrate again' : 'Narrate only';
}

let readyTimer = 0;
/** Asks which sentences the chosen voice has spoken already, shortly after the last change. */
function askReady() {
  clearTimeout(readyTimer);
  if (!doc || !engines) return;
  readyTimer = window.setTimeout(async () => {
    const key = doc?.key;
    const v = voiceChoice();
    let said = null;
    try {
      said = await api(`/api/doc/${key}/ready?engine=${encodeURIComponent(v.engine)}&voice=${encodeURIComponent(v.voice)}&speed=${v.speed}`);
    } catch {
      // The engine cannot run or has no voices; the panel already says so.
    }
    if (key !== doc?.key) return;
    setReady(said?.ready ?? null);
    const who = [engineOf(v.engine)?.name, voiceSelect.selectedOptions[0]?.text].filter(Boolean).join(', ');
    const left = said ? said.total - said.done : 0;
    $('ready-text').textContent = !said ? '' : left === 0 ? `All ${said.total} sentences are spoken in this voice.` : said.done ? `${said.done} of ${said.total} sentences are spoken in this voice. Making it speaks the other ${left}.` : `None of the ${said.total} sentences is spoken in this voice yet.`;
    $('ready-bar').style.width = said?.total ? `${(said.done / said.total) * 100}%` : '0';
    $('score-note').textContent = said ? `${who}  ·  ${said.done} of ${said.total} spoken` : '';
  }, 120);
}

engineSelect.addEventListener('change', () => {
  fillVoiceList(voiceSelect, engineSelect.value, remembered().engine === engineSelect.value ? remembered().voice : '');
  remember(voiceChoice());
  voiceChanged();
});
voiceSelect.addEventListener('change', () => {
  remember(voiceChoice());
  voiceChanged();
});
speed.addEventListener('input', () => {
  $('speed-out').textContent = Number(speed.value).toFixed(2);
  remember(voiceChoice());
  voiceChanged();
});
$('use-default').addEventListener('click', async () => {
  const v = voiceChoice();
  try {
    await saveSettings({ engine: v.engine, voice: v.engine === 'auto' ? '' : v.voice, speed: v.speed });
    await loadEngines();
  } catch (err) {
    problem(err.message);
  }
});

export async function make(kind, extra = {}) {
  problem('');
  try {
    showJob(await api(`/api/doc/${doc.key}/${kind}`, { ...voiceChoice(), narrate: true, ...extra }));
  } catch (err) {
    problem(err.message);
  }
}
$('draft').addEventListener('click', () => make('render', { narrate: false, silent: true }));
$('make').addEventListener('click', () => make('render'));
$('make-audio').addEventListener('click', () => make('render', { only: 'audio' }));
$('narrate').addEventListener('click', () => make('voice'));
$('engines-open').addEventListener('click', () => go('voices'));

// The sentence at the playhead, spoken by the chosen voice. When the playhead rests on a figure
// or a pause, the next sentence is the one heard.
$('hear').addEventListener('click', () => {
  const from = Math.max(0, indexAt(lines, time));
  const line = lines.slice(from).find((l) => l.kind === 'speech') ?? lines.find((l) => l.kind === 'speech');
  if (!line) return;
  problem('');
  pause();
  hear($('hear'), { ...voiceChoice(), text: line.spoken })
    .then(askReady)
    .catch((err) => problem(err.message));
});

/** Follows a job of the open document and reacts when it ends. The line at the foot shows its progress. */
function showJob(next) {
  if (!doc || next.key !== doc.key) return;
  if (job && next.id !== job.id && next.createdAt < job.createdAt) return;
  const before = job?.id === next.id ? job.status : null;
  job = next;
  const busy = isBusy(job);
  updateActions();
  if (busy || before === job.status) return;

  if (job.status === 'failed') problem(`${job.kind === 'voice' ? 'The narration' : job.kind === 'audio' ? 'The audio' : 'The video'} could not be made.\n${job.error ?? ''}`);
  // Narration changes the timing, so the document is read again and the preview rebuilt on it.
  api('/api/open', { path: doc.path }).then((summary) => {
    if (!doc || summary.key !== doc.key) return;
    const changed = redrawAfterJob || summary.mode !== doc.mode || summary.duration !== doc.duration || JSON.stringify(summary.engine) !== JSON.stringify(doc.engine);
    doc = summary;
    redrawAfterJob = false;
    updateActions();
    if (changed) {
      pause();
      loadDocument();
    } else {
      renderNarrationState();
      askReady();
    }
  });
}
onJob(showJob);

// ───────────────────────────── Reading, look and output ─────────────────────────────

const controls = /** @type {(HTMLInputElement | HTMLSelectElement)[]} */ ([...document.querySelectorAll('[data-setting]')]);

function paintRange(/** @type {HTMLInputElement} */ c) {
  const out = /** @type {HTMLElement | null} */ (c.parentElement?.querySelector('output'));
  if (out) out.textContent = c.dataset.unit === 'percent' ? `${Math.round(Number(c.value) * 100)}%` : `${Number(c.value).toFixed(1)}×`;
}

function valueOf(/** @type {HTMLInputElement | HTMLSelectElement} */ c) {
  if (c.type === 'checkbox') return /** @type {HTMLInputElement} */ (c).checked;
  if (c.dataset.type === 'boolean') return c.value === 'true';
  if (c.dataset.type === 'number' || c.type === 'range') return Number(c.value);
  if (c.dataset.type === 'list') return c.value.split(',').map((s) => s.trim()).filter(Boolean);
  return c.value;
}

/** The themes, each as its picture and name. The line under them is about the one in use. */
function paintThemes() {
  const box = $('themes');
  const now = setting('look.theme');
  box.replaceChildren();
  for (const theme of store.themes) {
    const picture = theme.preview ? el('img', { src: theme.preview, alt: '', width: 640, height: 360 }) : el('span', { class: 'no-preview', textContent: 'No picture' });
    const b = el('button', { type: 'button', class: 'theme', role: 'radio', 'aria-checked': String(theme.id === now), title: theme.description || theme.tagline }, picture, el('b', { textContent: theme.name }));
    b.addEventListener('click', () => saveSettings({ 'look.theme': theme.id }).catch((err) => problem(err.message)));
    box.append(b);
  }
  const chosen = store.themes.find((t) => t.id === now);
  $('theme-line').textContent = chosen ? chosen.tagline + (chosen.own ? ' From your themes folder.' : '') : '';
  // A theme that could not be read is said, with the reason, where it would have been chosen.
  const unread = [store.theme?.problem, ...(store.theme?.unread ?? []).map((t) => `The folder "${t.id}" is not shown: ${t.reason}.`)].filter(Boolean);
  $('theme-note').hidden = !unread.length;
  $('theme-note').textContent = unread.join(' ');
}

function paintRamps() {
  const box = $('ramps');
  box.replaceChildren();
  for (const [id, ramp] of Object.entries(store.ramps)) {
    const chosen = setting('look.ramp') === id;
    const b = el('button', { type: 'button', class: 'ramp', role: 'radio', 'aria-checked': String(chosen), title: ramp.name }, el('span', { textContent: ramp.name }), el('i', {}));
    /** @type {HTMLElement} */ (b.lastElementChild).style.background = rampGradient('to right', ramp);
    b.addEventListener('click', () => saveSettings({ 'look.ramp': id }).catch((err) => problem(err.message)));
    box.append(b);
  }
}

function paintControls() {
  for (const c of controls) {
    const value = setting(/** @type {string} */ (c.dataset.setting));
    if (c.type === 'checkbox') /** @type {HTMLInputElement} */ (c).checked = Boolean(value);
    else if (document.activeElement === c && c.type === 'text') continue;
    else if (c.dataset.type === 'list') c.value = (value ?? []).join(', ');
    else c.value = String(value);
    if (c.type === 'range') paintRange(/** @type {HTMLInputElement} */ (c));
  }
  $('format').textContent = `${setting('output.height')}p  ·  ${setting('stage.fps')} fps`;
  $('l-words-row').hidden = setting('look.under') !== 'words';
  paintThemes();
  paintRamps();
  paintEncoders();
}

for (const c of controls) {
  c.addEventListener('change', () => saveSettings({ [/** @type {string} */ (c.dataset.setting)]: valueOf(c) }).catch((err) => problem(err.message)));
  if (c.type === 'range') c.addEventListener('input', () => paintRange(/** @type {HTMLInputElement} */ (c)));
}

/** Graphics cards and the encoders that work now. Asked for when the Output tab is first opened. @type {any} */
let machine = null;
async function loadMachine() {
  if (machine) return;
  machine = await api('/api/machine').catch(() => null);
  paintEncoders();
}

function paintEncoders() {
  const select = /** @type {HTMLSelectElement} */ ($('o-encoder'));
  const now = setting('output.encoder');
  select.replaceChildren();
  const known = machine?.encoders ?? [];
  const automatic = known.find((e) => e.id === machine.automatic);
  const list = [{ id: 'auto', name: automatic ? `Automatic (${automatic.card ? 'graphics card' : 'processor'} now)` : 'Automatic', ok: true }, ...known];
  if (!list.some((e) => e.id === now)) list.push({ id: now, name: now, ok: true });
  for (const e of list) {
    const option = new Option(e.ok ? e.name : `${e.name} (cannot run now)`, e.id);
    option.disabled = !e.ok && e.id !== now;
    select.add(option);
  }
  select.value = now;
  const down = list.find((e) => e.card && !e.ok);
  const note = $('o-encoder-note');
  note.hidden = !down;
  if (down) note.textContent = `The graphics-card encoders cannot run now. ${down.reason}`;
}

$('lexicon-open').addEventListener('click', () => document.dispatchEvent(new CustomEvent('rhapsode:lexicon')));
$('stage-css').addEventListener('click', () => api('/api/reveal', { place: 'settings' }).catch(() => {}));
$('themes-folder').addEventListener('click', () => api('/api/reveal', { place: 'themes' }).catch(() => {}));

onSettings((changed) => {
  paintControls();
  if (plan && !$('studio').hidden) draw();
  // What is said and what is drawn come from these three groups; the preview is rebuilt on them.
  if (doc && changed.some((name) => /^(reading|look|stage)\./.test(name))) {
    // The server holds a job's plan fixed until capture has finished.
    if (job && isBusy(job)) redrawAfterJob = true;
    else reopen();
  }
});

onView(
  'studio',
  () => {
    if (!doc) return go('library');
    document.title = doc.title;
    history.replaceState(null, '', `#${encodeURIComponent(doc.path)}`);
    paintEngines();
    if (plan) {
      fitFrame();
      draw(true);
    }
  },
  pause,
);

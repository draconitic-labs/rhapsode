// @ts-check
/**
 * Videos: the queue, and everything that has been made. A job that is waiting can be moved or
 * cancelled, one that failed can be tried again. A finished file can be played, shown in its
 * folder, or traced back to the Markdown file it came from.
 */
import { $, api, clock, el, go, inOrder, isBusy, jobs, onJob, onSettings, onView, plural, progressOf, size, span, when } from './base.js';
import { openDocument } from './studio.js';

const KIND = { voice: 'Narration', render: 'Video', audio: 'Audio' };

/**
 * The rows of the queue, by job. A row is made once and then changed where it stands: progress
 * arrives several times a second, and a row rebuilt under the pointer would lose a press on Cancel.
 * @type {Map<string, { li: HTMLElement, state: HTMLElement, sub: HTMLElement, buttons: Record<string, HTMLButtonElement>, meter: HTMLElement, bar: HTMLElement, problem: HTMLElement }>}
 */
const rows = new Map();

function queueRow(job) {
  const ask = (what, body = {}) => api(`/api/jobs/${job.id}/${what}`, body).catch(() => {});
  const button = (text, label, fn, cls = 'quiet-button') => {
    const b = /** @type {HTMLButtonElement} */ (el('button', { type: 'button', class: cls, textContent: text, 'aria-label': label, title: label }));
    b.addEventListener('click', fn);
    return b;
  };
  const buttons = {
    up: button('↑', `Make ${job.title} sooner`, () => ask('move', { by: -1 }), 'icon-button'),
    down: button('↓', `Make ${job.title} later`, () => ask('move', { by: 1 }), 'icon-button'),
    retry: button('Try again', `Try ${job.title} again`, () => ask('retry'), 'button'),
    cancel: button('Cancel', `Cancel ${job.title}`, () => ask('cancel')),
    dismiss: button('Dismiss', `Take ${job.title} off this list`, () => ask('dismiss')),
  };
  const state = el('span', { class: 'kind', textContent: KIND[job.kind] });
  const sub = el('p', { class: 'q-sub' });
  const bar = el('i', {});
  const meter = el('div', { class: 'meter' }, bar);
  const problem = el('p', { class: 'problem', hidden: true });
  const li = el('li', { 'data-job': job.id }, el('div', { class: 'q-line' }, el('b', { textContent: job.title }), state, el('span', { class: 'push' }), ...Object.values(buttons)), sub, meter, problem);
  return { li, state, sub, buttons, meter, bar, problem };
}

function paintQueue() {
  const waiting = inOrder();
  const broke = [...jobs.values()].filter((j) => j.status === 'failed').sort((a, b) => a.finishedAt - b.finishedAt);
  const list = [...waiting, ...broke];
  const showing = new Set(list.map((j) => j.id));
  for (const [id, row] of rows) {
    if (showing.has(id)) continue;
    row.li.remove();
    rows.delete(id);
  }
  const queued = waiting.filter((j) => j.status === 'queued');
  list.forEach((job, i) => {
    let row = rows.get(job.id);
    if (!row) rows.set(job.id, (row = queueRow(job)));
    if ($('queue').children[i] !== row.li) $('queue').insertBefore(row.li, $('queue').children[i] ?? null);
    const failed = job.status === 'failed';
    const running = job.status === 'running';
    const q = queued.indexOf(job);
    row.buttons.up.hidden = row.buttons.down.hidden = q === -1 || queued.length < 2;
    row.buttons.up.disabled = q === 0;
    row.buttons.down.disabled = q === queued.length - 1;
    row.buttons.cancel.hidden = failed;
    row.buttons.retry.hidden = row.buttons.dismiss.hidden = !failed;
    row.meter.hidden = !running;
    row.problem.hidden = !failed;
    row.state.textContent = failed ? `${KIND[job.kind]} could not be made` : KIND[job.kind];
    if (failed) row.problem.textContent = job.error ?? '';
    const p = progressOf(job);
    const parts = failed ? [] : running ? [p.step, p.text, `${span((Date.now() - job.startedAt) / 1000)} so far`, p.left] : [q === 0 ? 'Next' : `${q + 1} in line`];
    row.sub.replaceChildren(...[...parts, job.voice].filter(Boolean).map((t) => el('span', { textContent: t })));
    row.bar.style.width = `${p.whole * 100}%`;
  });
  $('queue-count').textContent = [waiting.length && plural(waiting.length, 'job'), broke.length && `${broke.length} failed`].filter(Boolean).join(', ');
  $('queue-note').hidden = list.length > 0;
}

async function paintFinished() {
  let data;
  const note = $('finished-note');
  try {
    data = await api('/api/videos');
  } catch (err) {
    note.hidden = false;
    note.textContent = `The videos folder could not be read: ${err.message}`;
    return;
  }
  const body = $('finished');
  body.replaceChildren();
  for (const item of data.list) {
    const file = item.video ?? item.audio;
    const reveal = (open) => api('/api/reveal', { path: file, open }).catch(() => {});
    const button = (text, fn, more = {}) => {
      const b = el('button', { type: 'button', class: 'quiet-button', textContent: text, ...more });
      b.addEventListener('click', fn);
      return b;
    };
    body.append(
      el(
        'tr',
        {},
        el('td', { class: 'c-name', textContent: item.title, title: item.title }),
        el('td', { class: 'c-kind', textContent: item.video ? (item.height ? `Video, ${item.height}p` : 'Video') : 'Audio only' }),
        el('td', { class: 'c-num', textContent: item.duration ? clock(item.duration) : '' }),
        el('td', { class: 'c-num', textContent: size(item.bytes) }),
        el('td', { class: 'c-when', textContent: when(item.mtime) }),
        el(
          'td',
          { class: 'c-act' },
          button('Play', () => reveal(true)),
          button('Show in folder', () => reveal(false)),
          button('Open in studio', () => openDocument(item.source), { disabled: !item.source, title: item.source ?? 'The Markdown file it was made from is no longer where it was' }),
        ),
      ),
    );
  }
  const none = !data.list.length;
  $('finished-table').hidden = none;
  $('finished-count').textContent = none ? '' : String(data.list.length);
  note.hidden = $('finished-go').hidden = !none;
  note.textContent = 'Nothing has been made yet. Choose a file in the library and press Make video.';
}
$('finished-go').addEventListener('click', () => go('library'));

let wasBusy = new Set();
onJob((job) => {
  if ($('videos').hidden) return;
  paintQueue();
  // A job that has just ended may have added a file.
  if (wasBusy.has(job.id) && !isBusy(job)) paintFinished();
  if (isBusy(job)) wasBusy.add(job.id);
  else wasBusy.delete(job.id);
});
setInterval(() => !$('videos').hidden && inOrder().length && paintQueue(), 5000);
onSettings((changed) => changed.includes('outputDir') && !$('videos').hidden && paintFinished());
onView('videos', () => {
  document.title = 'Videos';
  wasBusy = new Set([...jobs.values()].filter(isBusy).map((j) => j.id));
  paintQueue();
  paintFinished();
});

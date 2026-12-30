// @ts-check
/** One box to find a file or do anything, opened with Ctrl K. */
import { $, api, el, go, tilde } from './base.js';
import { make, openDocument, openNow, step, togglePlay } from './studio.js';

const dialog = /** @type {HTMLDialogElement} */ ($('commands'));
const query = /** @type {HTMLInputElement} */ ($('commands-query'));
const list = $('commands-list');
/** @type {{ name: string, about?: string, key?: string, run: () => any }[]} */
let shown = [];
let chosen = 0;
let request = 0;

const press = (id) => () => $(id).click();
function actions() {
  const doc = openNow();
  const here = doc && !$('studio').hidden;
  return [
    doc && { name: 'Make video', about: doc.title, run: () => (go('studio'), make('render')) },
    doc && { name: 'Make audio only', about: doc.title, run: () => (go('studio'), make('render', { only: 'audio' })) },
    doc && { name: 'Narrate only', about: doc.title, run: () => (go('studio'), make('voice')) },
    here && { name: 'Play or pause', key: 'Space', run: togglePlay },
    here && { name: 'Next sentence', run: () => step(1) },
    here && { name: 'Sentence before', run: () => step(-1) },
    here && { name: 'Hear this sentence', run: press('hear') },
    here && { name: 'Reword this sentence', run: press('reword-now') },
    here && { name: 'Leave this block out', run: press('skip-now') },
    here && { name: 'Find in the script', key: 'Ctrl F', run: () => /** @type {HTMLInputElement} */ ($('script-find')).select() },
    { name: 'Library', about: 'Choose a file', run: () => go('library') },
    doc && { name: 'Studio', about: doc.title, run: () => go('studio') },
    { name: 'Videos', about: 'The queue and what has been made', run: () => go('videos') },
    { name: 'Voices', about: 'Engines, graphics cards, comparing voices', run: () => go('voices') },
    { name: 'Compare voices', run: () => (go('voices'), document.dispatchEvent(new CustomEvent('rhapsode:compare'))) },
    { name: 'Pronunciations', run: () => document.dispatchEvent(new CustomEvent('rhapsode:lexicon')) },
    { name: 'Open the videos folder', run: () => api('/api/reveal', { place: 'videos' }).catch(() => {}) },
  ].filter(Boolean);
}

const matches = (text, words) => words.every((w) => text.toLowerCase().includes(w));

async function paint() {
  const mine = ++request;
  const words = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const doing = actions().filter((a) => matches(`${a.name} ${words.length > 1 ? (a.about ?? '') : ''}`, words));
  put(doing, words.length ? [] : null);
  const files = await (words.length ? api(`/api/library?q=${encodeURIComponent(query.value.trim())}&limit=8`).then((d) => d.files) : api('/api/recent')).catch(() => []);
  if (mine === request) put(doing, files.slice(0, 8));
}

function put(doing, files) {
  const open = (files ?? []).map((f) => ({ name: f.title ?? f.name, about: tilde(f.folder), run: () => openDocument(f.path) }));
  // With nothing typed, the files opened lately come first; otherwise what can be done.
  shown = query.value.trim() ? [...doing, ...open] : [...open.slice(0, 5), ...doing];
  chosen = Math.min(chosen, Math.max(0, shown.length - 1));
  list.replaceChildren(
    ...shown.map((c, i) => {
      const li = el('li', { role: 'option', id: `command-${i}`, 'aria-selected': String(i === chosen) }, el('b', { textContent: c.name }), c.about && el('span', { textContent: c.about }), c.key && el('kbd', { textContent: c.key }));
      li.addEventListener('pointermove', () => i !== chosen && pick(i));
      li.addEventListener('click', () => run(i));
      return li;
    }),
  );
  if (!shown.length) list.append(el('li', { class: 'none', textContent: files ? 'Nothing here is called that.' : 'Looking' }));
  query.setAttribute('aria-activedescendant', shown.length ? `command-${chosen}` : '');
}

function pick(i) {
  chosen = (i + shown.length) % Math.max(1, shown.length);
  [...list.children].forEach((li, k) => li.setAttribute('aria-selected', String(k === chosen)));
  list.children[chosen]?.scrollIntoView({ block: 'nearest' });
  query.setAttribute('aria-activedescendant', `command-${chosen}`);
}
function run(i) {
  const command = shown[i];
  dialog.close();
  command?.run();
}

export function openCommands() {
  if (dialog.open) return dialog.close();
  if (document.querySelector('dialog[open]')) return;
  query.value = '';
  chosen = 0;
  dialog.showModal();
  paint();
}

query.addEventListener('input', () => {
  chosen = 0;
  paint();
});
query.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    pick(chosen + (e.key === 'ArrowDown' ? 1 : -1));
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    run(chosen);
  }
});
// A press outside the box closes it.
dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());
$('commands-open').addEventListener('click', openCommands);
document.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'k' || !(e.ctrlKey || e.metaKey)) return;
  e.preventDefault();
  openCommands();
});

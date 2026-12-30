// @ts-check
/**
 * The library: choosing a file. The places at the left say what the list shows: files opened
 * lately, every Markdown file under the library's folders, or one of those folders. Browsing
 * shows one folder of the disk at a time, which reaches files anywhere and is where folders are
 * added. Files can be opened one at a time, or chosen in number and made together.
 */
import { $, api, el, engineOf, engines, fillEngines, fillVoiceList, go, number, onEngines, onSettings, onView, plural, saveSettings, setting, store, tilde, usualVoice, when } from './base.js';

import { engraving } from '../player/engraving.js';

const query = /** @type {HTMLInputElement} */ ($('query'));
const PAGE = 200;
const SAMPLE = '{root}/examples/spring.md';
/** What the list shows: `recent`, `` for every folder, or one folder of the library. */
let place = '';
let sort = '';
let from = 0;
let request = 0;
/** The folder being browsed, or null when the list is showing. @type {any} */
let browsing = null;
let typing = 0;
/** The files on show now, for choosing all of them. @type {any[]} */
let showing = [];
/** Paths chosen to be made together, with their names. @type {Map<string, string>} */
const chosen = new Map();

/** Set by the studio: opens a document. @type {(path: string) => Promise<void>} */
let openDocument = async () => {};
export const setOpener = (fn) => (openDocument = fn);

const note = (text) => {
  $('library-note').hidden = !text;
  $('library-note').textContent = text ?? '';
};

// The cover is a shortcut, never an implicit open or a file scan.
async function resumeShelf() {
  $('feature').removeAttribute('data-ready');
  const recent = await api('/api/recent').catch(() => []);
  const first = recent[0];
  const title = first?.title || 'How a spring settles';
  $('feature-title').textContent = title;
  $('feature-title').title = title;
  $('feature-tag').textContent = first ? 'Continue editing' : 'Sample project';
  $('resume').textContent = first ? 'Open in studio' : 'Explore sample';
  $('resume').onclick = () => openDocument(first?.path ?? SAMPLE);
  if ($('cover-art').dataset.title !== title) {
    $('cover-art').innerHTML = engraving(title + title, 'cover');
    $('cover-art').dataset.title = title;
  }
  $('return-to').hidden = !recent.length;
  $('feature').setAttribute('data-ready', '');
  $('recent-links').replaceChildren(...recent.slice(0, 6).map(file =>
    el('button', { type: 'button', textContent: file.title || file.name, title: tilde(file.path), onclick: () => openDocument(file.path) })
  ));
}
$('open-sample').onclick = () => openDocument(SAMPLE);
$('open-folder').onclick = () => $('browse-open').click();

/**
 * A line at the top of the list, above the rows, for what matters now: how a document is opened,
 * or why one did not open. It stays until the person does something else here.
 */
export function say(text, wrong = false) {
  $('library-say').hidden = !text;
  $('library-say').textContent = text ?? '';
  $('library-say').classList.toggle('problem', wrong);
}

// ───────────────────────────── Rows ─────────────────────────────

function fileRow(file) {
  const tr = el('tr', { class: chosen.has(file.path) ? 'picked' : '' });
  const pick = /** @type {HTMLInputElement} */ (el('input', { type: 'checkbox', checked: chosen.has(file.path), 'aria-label': `Choose ${file.name}` }));
  pick.addEventListener('change', () => {
    if (pick.checked) chosen.set(file.path, file.name);
    else chosen.delete(file.path);
    tr.classList.toggle('picked', pick.checked);
    paintChosen();
  });
  const open = el('button', { type: 'button', textContent: file.name, title: file.name });
  open.addEventListener('click', () => {
    tr.classList.add('opening');
    openDocument(file.path).finally(() => tr.classList.remove('opening'));
  });
  tr.append(
    el('td', { class: 'c-pick' }, file.mtime ? pick : null),
    el('td', { class: 'c-name' }, open),
    // A long folder is cut at its start, so its end stays readable.
    el('td', { class: 'c-folder', title: file.folder }, el('bdi', { textContent: file.folder })),
    el('td', { class: 'c-made', textContent: { video: 'Video', audio: 'Audio' }[file.made] ?? (file.made ? 'Made' : '') }),
    el('td', { class: 'c-when', textContent: file.mtime ? when(file.at ?? file.mtime) : '' }),
  );
  return tr;
}

function folderRow(folder) {
  const open = el('button', { type: 'button', textContent: folder.name });
  open.addEventListener('click', () => browse(folder.path));
  return el('tr', { class: 'dir' }, el('td', { class: 'c-pick' }), el('td', { class: 'c-name' }, open), el('td', { class: 'c-folder', textContent: 'Folder' }), el('td', { class: 'c-made' }), el('td', { class: 'c-when' }));
}

function list(rows, files) {
  showing = files.filter((f) => f.mtime);
  $('files').replaceChildren(...rows);
  $('files').closest('.rows-box')?.scrollTo(0, 0);
  paintChosen();
}

// ───────────────────────────── The list ─────────────────────────────

export async function loadLibrary() {
  if (browsing) return;
  const mine = ++request;
  const q = query.value.trim();
  $('feature').hidden = Boolean(q || place || from);
  $('place-name').textContent = q ? 'Results' : place === 'recent' ? 'Recent' : place.split('/').pop() || 'All files';
  const asPath = /^(~|\/).*\.(md|markdown)$/i.test(q);
  const asFolder = !asPath && /^(~|\/)/.test(q);
  const recent = place === 'recent' && !q;
  for (const b of document.querySelectorAll('.files-table th [data-sort]')) {
    /** @type {HTMLElement} */ (b).toggleAttribute('disabled', recent);
    if (!recent && /** @type {HTMLElement} */ (b).dataset.sort === sort) b.setAttribute('aria-sort', sort ? 'ascending' : 'descending');
    else b.removeAttribute('aria-sort');
  }
  let data;
  try {
    data = recent ? await api('/api/recent') : await api(`/api/library?q=${encodeURIComponent(asPath ? '' : q)}&limit=${PAGE}&from=${from}&sort=${sort}&root=${encodeURIComponent(place === 'recent' ? '' : place)}`);
  } catch (err) {
    return note(`The library could not be read: ${err.message}`);
  }
  if (mine !== request || browsing) return;

  /** @type {Element | null} */ ($('files').closest('table'))?.querySelector('.c-when button')?.replaceChildren(recent ? 'Opened' : 'Modified');
  if (recent) {
    list(data.map(fileRow), data);
    $('count').textContent = plural(data.length, 'file');
    $('pages').hidden = true;
    return note(data.length ? '' : 'Files you open are listed here. Choose “All files” to find one.');
  }
  const files = asPath ? [] : data.files;
  const rows = files.map(fileRow);
  // A pasted path is offered as it stands: a Markdown file to open, or a folder to browse.
  if (asPath) rows.unshift(fileRow({ path: q, name: `Open ${q.split('/').pop()}`, folder: q.slice(0, q.lastIndexOf('/')) || '/', mtime: 0 }));
  else if (asFolder) rows.unshift(folderRow({ path: q, name: `Browse ${q.replace(/\/+$/, '') || '/'}` }));
  list(rows, files);

  const matched = q && !asPath ? data.matched : data.matched ?? data.total;
  $('count').textContent = data.scanning && !data.total ? 'Listing files' : q && !asPath ? `${number.format(matched)} of ${number.format(data.total)}` : plural(matched, 'file');
  $('pages').hidden = asPath || matched <= PAGE;
  $('page-text').textContent = `${number.format(from + 1)} to ${number.format(Math.min(matched, from + files.length))} of ${number.format(matched)}`;
  /** @type {HTMLButtonElement} */ ($('page-back')).disabled = from === 0;
  /** @type {HTMLButtonElement} */ ($('page-on')).disabled = from + PAGE >= matched;
  note(
    asPath || files.length || data.scanning
      ? ''
      : q
        ? `No Markdown file matches “${q}”. Paste a full path to open a file outside these folders, or browse the disk.`
        : 'No Markdown files were found here. Browse the disk to add a folder, or paste the full path of a file above.',
  );
  if (data.scanning) setTimeout(() => mine === request && loadLibrary(), 700);
}

/** Goes to a place of the list, from its start. */
function goTo(where) {
  say('');
  place = where;
  from = 0;
  if (browsing) closeBrowse();
  else {
    if (where === 'recent') query.value = '';
    loadLibrary();
  }
  paintPlaces();
}

/** The places at the left. The cross beside a folder takes it out of the library; nothing on disk is touched. */
function paintPlaces() {
  const roots = /** @type {string[]} */ (setting('libraryRoots') ?? []);
  if (place && place !== 'recent' && !roots.includes(place)) place = '';
  const row = (label, value, title) => {
    const b = el('button', { type: 'button', 'aria-pressed': String(!browsing && place === value), textContent: label, title });
    b.addEventListener('click', () => goTo(value));
    return b;
  };
  $('roots').replaceChildren(el('li', {}, row('Recent', 'recent', 'Files opened in the studio')), el('li', {}, row('All files', '', 'Every Markdown file in these folders')), el('li', { class: 'rule', role: 'separator' }));
  for (const dir of roots) {
    const remove = el('button', { type: 'button', class: 'take-out', 'aria-label': `Take ${tilde(dir)} out of the library`, title: 'Take this folder out of the list. Nothing on disk is touched.', textContent: '×' });
    remove.addEventListener('click', async () => {
      await saveSettings({ libraryRoots: roots.filter((r) => r !== dir) });
      await api('/api/library?refresh=1&limit=1');
      loadLibrary();
    });
    $('roots').append(el('li', { 'data-root': dir }, row(tilde(dir).replace(/^~\//, ''), dir, tilde(dir)), remove));
  }
}

for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.files-table th [data-sort]'))) {
  b.addEventListener('click', () => {
    sort = b.dataset.sort ?? '';
    from = 0;
    if (!browsing) loadLibrary();
  });
}
$('page-back').addEventListener('click', () => ((from = Math.max(0, from - PAGE)), loadLibrary()));
$('page-on').addEventListener('click', () => ((from += PAGE), loadLibrary()));

query.addEventListener('input', () => {
  say('');
  if (browsing) closeBrowse(false);
  clearTimeout(typing);
  from = 0;
  typing = window.setTimeout(loadLibrary, 90);
});
query.addEventListener('keydown', (e) => {
  const first = /** @type {HTMLElement | null} */ ($('files').querySelector('.c-name button'));
  if (e.key === 'Enter') first?.click();
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    first?.focus();
  }
});
$('files').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const row = /** @type {HTMLElement} */ (e.target).closest('tr');
  const next = e.key === 'ArrowDown' ? row?.nextElementSibling : row?.previousElementSibling;
  if (next) /** @type {HTMLElement} */ (next.querySelector('.c-name button')).focus();
  else if (e.key === 'ArrowUp') query.focus();
});

// ───────────────────────────── Browsing ─────────────────────────────

async function browse(dir) {
  say('');
  let data;
  try {
    data = await api(`/api/browse?dir=${encodeURIComponent(dir)}`);
  } catch (err) {
    return say(err.message, true);
  }
  request++;
  clearTimeout(typing);
  browsing = data;
  $('feature').hidden = true;
  $('place-name').textContent = 'Browse';
  $('browse').hidden = false;
  $('pages').hidden = true;
  paintPlaces();

  // The path as steps that can each be gone back to, after the places a path can start from.
  const crumbs = $('crumbs');
  crumbs.replaceChildren();
  const step = (label, path, here) => {
    const b = el('button', { type: 'button', class: 'crumb', textContent: label, 'aria-current': String(Boolean(here)) });
    b.addEventListener('click', () => browse(path));
    return b;
  };
  for (const start of data.places) if (!data.dir.startsWith(start.path)) {
    const other = step(start.name, start.path, false);
    other.classList.add('place');
    crumbs.append(other);
  }
  const parts = data.dir.split('/').filter(Boolean);
  crumbs.append(step('/', '/', parts.length === 0));
  parts.forEach((part, i) => crumbs.append(step(part, '/' + parts.slice(0, i + 1).join('/'), i === parts.length - 1), el('span', { class: 'sep', textContent: '/' })));
  crumbs.lastElementChild?.matches('.sep') && crumbs.lastElementChild.remove();

  list([...data.folders.map(folderRow), ...data.files.map(fileRow)], data.files);
  $('count').textContent = `${plural(data.folders.length, 'folder')}, ${plural(data.files.length, 'file')}`;
  $('browse-add').hidden = data.inLibrary;
  note(data.folders.length || data.files.length ? '' : 'This folder holds no folders and no Markdown files.');
}

function closeBrowse(reload = true) {
  if (reload) query.value = '';
  browsing = null;
  $('browse').hidden = true;
  paintPlaces();
  if (reload) loadLibrary();
}

$('browse-open').addEventListener('click', () => browse((place !== 'recent' && place) || store.settings.libraryRoots[0] || '~'));
$('browse-close').addEventListener('click', () => closeBrowse());
$('browse-add').addEventListener('click', async () => {
  const dir = browsing.dir;
  await saveSettings({ libraryRoots: [...setting('libraryRoots'), dir] });
  await api('/api/library?refresh=1&limit=1');
  place = dir;
  from = 0;
  closeBrowse();
});

// ───────────────────────────── Several at once ─────────────────────────────

const engineSelect = /** @type {HTMLSelectElement} */ ($('chosen-engine'));
const voiceSelect = /** @type {HTMLSelectElement} */ ($('chosen-voice'));
const pickAll = /** @type {HTMLInputElement} */ ($('pick-all'));

function paintChosen() {
  const here = showing.filter((f) => chosen.has(f.path)).length;
  pickAll.checked = showing.length > 0 && here === showing.length;
  pickAll.indeterminate = here > 0 && here < showing.length;
  pickAll.disabled = !showing.length;
  const was = $('chosen').hidden;
  $('chosen').hidden = chosen.size === 0;
  if (!chosen.size) return;
  if (was && engines) {
    const { id, voice } = usualVoice();
    fillEngines(engineSelect, id);
    fillVoiceList(voiceSelect, engineSelect.value, voice?.id);
  }
  $('chosen-count').textContent = `${plural(chosen.size, 'file')} chosen`;
  const engine = engineOf(engineSelect.value);
  const ready = Boolean(engine?.status.ok);
  $('chosen-note').hidden = ready;
  $('chosen-note').textContent = !engine ? 'No voice engine can run. Voices says why.' : ready ? '' : `${engine.name} cannot run yet. ${engine.status.reason}.`;
  /** @type {HTMLButtonElement} */ ($('chosen-video')).disabled = !ready;
  /** @type {HTMLButtonElement} */ ($('chosen-audio')).disabled = !ready;
  $('chosen-video').textContent = chosen.size === 1 ? 'Make video' : 'Make videos';
}

pickAll.addEventListener('change', () => {
  for (const f of showing) {
    if (pickAll.checked) chosen.set(f.path, f.name);
    else chosen.delete(f.path);
  }
  for (const box of /** @type {NodeListOf<HTMLInputElement>} */ ($('files').querySelectorAll('.c-pick input'))) {
    box.checked = pickAll.checked;
    box.closest('tr')?.classList.toggle('picked', pickAll.checked);
  }
  paintChosen();
});
engineSelect.addEventListener('change', () => {
  fillVoiceList(voiceSelect, engineSelect.value, '');
  paintChosen();
});

async function makeChosen(only) {
  const paths = [...chosen.keys()];
  try {
    await api('/api/batch', { paths, only, engine: engineSelect.value, voice: voiceSelect.value, speed: usualVoice().speed });
  } catch (err) {
    $('chosen-note').hidden = false;
    $('chosen-note').textContent = err.message;
    return;
  }
  clear();
  go('videos');
}
function clear() {
  chosen.clear();
  for (const box of /** @type {NodeListOf<HTMLInputElement>} */ ($('files').querySelectorAll('.c-pick input'))) box.checked = false;
  for (const tr of $('files').querySelectorAll('.picked')) tr.classList.remove('picked');
  paintChosen();
}
$('chosen-video').addEventListener('click', () => makeChosen('video'));
$('chosen-audio').addEventListener('click', () => makeChosen('audio'));
$('chosen-clear').addEventListener('click', clear);

onSettings((changed) => {
  paintPlaces();
  if (changed.includes('libraryRoots')) loadLibrary();
});
onEngines(paintChosen);
onView(
  'library',
  () => {
    document.title = 'Rhapsode';
    resumeShelf();
    if (browsing) browse(browsing.dir);
    else loadLibrary();
    query.focus({ preventScroll: true });
  },
  () => say(''),
);

// @ts-check
/**
 * Pronunciations: the user's list of words and how each is said, applied to every voice just
 * before the text is sent. Changes are made on the page and written when Save is pressed.
 */
import { $, api, el, hear, plural, tilde, usualVoice } from './base.js';

const dialog = /** @type {HTMLDialogElement} */ ($('lexicon'));
/** @type {{ from: string, to: string }[]} */
let entries = [];
let unsaved = false;
/** The entry last removed and where it stood, for Undo. @type {{ at: number, entry: { from: string, to: string } } | null} */
let removed = null;

const problem = (message) => {
  $('lex-problem').hidden = !message;
  $('lex-problem').textContent = message ?? '';
};
const state = (text) => ($('lex-state').textContent = text);
const field = (id) => /** @type {HTMLInputElement} */ ($(id));

function changed() {
  unsaved = true;
  state('Not saved yet.');
  paintState();
}
/** Closing without saving is called what it is. */
function paintState() {
  $('lex-close').textContent = unsaved ? 'Discard changes' : 'Close';
  /** @type {HTMLButtonElement} */ ($('lex-save')).disabled = !unsaved;
  $('lex-undo').hidden = !removed;
}

/** Speaks a respelling with the voice new videos start with. */
function speak(button, text) {
  const { engine, voice, speed } = usualVoice();
  if (!engine || !text.trim()) return;
  problem('');
  hear(button, { engine: engine.id, voice: voice?.id ?? '', speed, text }).catch((err) => problem(err.message));
}

function paint() {
  const q = field('lex-filter').value.trim().toLowerCase();
  const list = $('lex-rows');
  list.replaceChildren();
  let shown = 0;
  entries.forEach((entry, i) => {
    if (q && !entry.from.toLowerCase().includes(q) && !entry.to.toLowerCase().includes(q)) return;
    shown++;
    const from = /** @type {HTMLInputElement} */ (el('input', { type: 'text', value: entry.from, spellcheck: false, 'aria-label': 'Word or phrase' }));
    const to = /** @type {HTMLInputElement} */ (el('input', { type: 'text', value: entry.to, spellcheck: false, 'aria-label': 'Said as' }));
    from.addEventListener('input', () => ((entries[i].from = from.value), changed()));
    to.addEventListener('input', () => ((entries[i].to = to.value), changed()));
    const listen = el('button', { type: 'button', class: 'quiet-button', textContent: 'Hear' });
    listen.addEventListener('click', () => speak(listen, to.value));
    const remove = el('button', { type: 'button', class: 'icon-button', 'aria-label': `Remove ${entry.from}`, title: 'Remove', textContent: '×' });
    remove.addEventListener('click', () => {
      removed = { at: i, entry };
      entries.splice(i, 1);
      changed();
      paint();
    });
    list.append(el('li', {}, from, to, listen, remove));
  });
  $('lex-count').textContent = q ? `${shown} of ${plural(entries.length, 'entry', 'entries')}` : plural(entries.length, 'entry', 'entries');
  if (!entries.length) list.append(el('li', { class: 'empty', textContent: 'No entries yet. Add a word a voice gets wrong, and how it should sound.' }));
}

async function open() {
  problem('');
  try {
    const data = await api('/api/lexicon');
    entries = data.entries;
    unsaved = false;
    removed = null;
    state(tilde(data.file));
  } catch (err) {
    problem(err.message);
  }
  field('lex-filter').value = '';
  paint();
  paintState();
  if (!dialog.open) dialog.showModal();
}

function add() {
  const from = field('lex-from').value.trim();
  const to = field('lex-to').value.trim();
  if (!from || !to) return problem('Give the word and how it is said.');
  problem('');
  entries.unshift({ from, to });
  field('lex-from').value = '';
  field('lex-to').value = '';
  changed();
  paint();
  field('lex-from').focus();
}

$('lex-add').addEventListener('click', add);
for (const id of ['lex-from', 'lex-to']) field(id).addEventListener('keydown', (e) => e.key === 'Enter' && add());
$('lex-hear').addEventListener('click', () => speak($('lex-hear'), field('lex-to').value || field('lex-from').value));
field('lex-filter').addEventListener('input', paint);

$('lex-read').addEventListener('click', async () => {
  problem('');
  try {
    const data = await api('/api/lexicon/read', { path: field('lex-path').value });
    const have = new Set(entries.map((e) => e.from));
    const fresh = data.entries.filter((e) => !have.has(e.from));
    entries.push(...fresh);
    if (fresh.length) changed();
    state(`${plural(fresh.length, 'entry', 'entries')} added${data.entries.length - fresh.length ? `, ${data.entries.length - fresh.length} already here` : ''}.${fresh.length ? ' Not saved yet.' : ''}`);
    paint();
  } catch (err) {
    problem(err.message);
  }
});

$('lex-save').addEventListener('click', async () => {
  problem('');
  try {
    const data = await api('/api/lexicon', { entries });
    entries = data.entries;
    unsaved = false;
    removed = null;
    state('Saved. Used from the next narration.');
    paint();
    paintState();
  } catch (err) {
    problem(err.message);
  }
});
$('lex-undo').addEventListener('click', () => {
  if (!removed) return;
  entries.splice(removed.at, 0, removed.entry);
  removed = null;
  changed();
  paint();
});
$('lex-close').addEventListener('click', () => dialog.close());
// Escape closes a dialog; with changes not yet saved it is kept open and says so.
dialog.addEventListener('cancel', (e) => {
  if (!unsaved) return;
  e.preventDefault();
  state('Not saved yet. Save, or press Discard changes.');
});

document.addEventListener('rhapsode:lexicon', open);

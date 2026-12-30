// @ts-check
/**
 * Voices: the engines that speak, and the graphics cards they speak on. An engine can be heard,
 * compared with others, made the one new videos start with, and (when it is the user's own)
 * changed or removed. A new engine is described here and saved as a folder; nothing else in
 * Rhapsode knows which engines exist.
 */
import { $, api, el, engineOf, engines, fillEngines, fillVoiceList, hear, loadEngines, onEngines, onView, remember, saveSettings, span, tilde } from './base.js';

/** What is shown: an engine's id, `auto`, `compare`, or `new:<kind>` while one is being described. @type {string | null} */
let selected = null;
/** Graphics cards, from /api/cards. @type {{ cards: { index: number, uuid: string, name: string, memoryMiB: number, usedMiB: number, busy: number }[], error?: string, note?: string } | null} */
let machine = null;
let sampleText = 'The sign of the discriminant decides everything: two real roots, one repeated root, or a complex pair.';

const KIND = {
  'http-openai': { name: 'A speech server', short: 'Speech server' },
  batch: { name: 'A worker that keeps a model loaded', short: 'Worker' },
  command: { name: 'A program run for each sentence', short: 'Program' },
};

/** What a new engine of each kind starts as. */
const TEMPLATES = {
  'http-openai': { name: '', description: '', kind: 'http-openai', baseUrl: 'http://127.0.0.1:8880', model: '', voices: [], defaultVoice: '' },
  batch: { name: '', description: '', kind: 'batch', command: ['python3', '{engineDir}/worker.py', '{job}'], voices: [{ id: 'default', name: 'Default' }], defaultVoice: 'default' },
  command: { name: '', description: '', kind: 'command', command: ['program', '--voice', '{voice.id}', '--output', '{out}'], input: 'stdin', voices: [{ id: 'default', name: 'Default' }], defaultVoice: 'default' },
};

function select(id) {
  selected = id;
  paint();
}

function paint() {
  if (!engines) return;
  const list = $('engine-list');
  const known = selected === 'auto' || selected === 'compare' || selected?.startsWith('new:') || engines.engines.some((e) => e.id === selected);
  if (!known) selected = engines.default.asked === 'auto' ? 'auto' : engines.default.engine;
  const row = (id, name, state, ok, small) => {
    const button = el('button', { type: 'button', 'aria-current': String(selected === id) }, el('b', { textContent: name }), state && el('span', { class: ok ? 'ok' : 'no', textContent: state }), small && el('small', { textContent: small }));
    button.addEventListener('click', () => select(id));
    return el('li', {}, button);
  };
  const best = engineOf('auto');
  const usual = 'New videos start with this';
  list.replaceChildren(
    row('auto', 'Automatic', best ? '' : 'None ready', false, [best && `The best that can run: ${best.name}`, engines.default.asked === 'auto' && usual].filter(Boolean).join('. ')),
    row('compare', 'Compare voices', '', true, 'One sentence, up to three voices'),
    el('li', { class: 'rule', role: 'separator' }),
    ...[...engines.engines].sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name)).map((e) => row(e.id, e.name, e.status.ok ? 'Ready' : 'Not ready', e.status.ok, [KIND[e.kind]?.short, e.own && 'yours', engines?.default.asked === e.id && usual.toLowerCase()].filter(Boolean).join(', '))),
  );
  paintDetail();
}

// ───────────────────────────── One engine ─────────────────────────────

/** A labelled control of the engine form. */
function field(label, control, hint) {
  return el('label', { class: 'f' }, el('span', { class: 'label', textContent: label }), control, hint && el('span', { class: 'hint', textContent: hint }));
}
const input = (name, value, more = {}) => el('input', { type: 'text', name, value: value ?? '', spellcheck: false, autocomplete: 'off', ...more });
const area = (name, value, rows, more = {}) => el('textarea', { name, value: value ?? '', rows, spellcheck: false, ...more });

const gb = (mib) => `${(mib / 1024).toFixed(1)} GB`;
const cardName = (c) => `${c.name.replace(/^NVIDIA GeForce /, '')}, ${Math.round(c.memoryMiB / 1024)} GB`;

/**
 * Where an engine may run. `kept` is what its description says now: nothing, every card, or a list
 * of cards. Cards are named by their own ids, which stay theirs when another is fitted.
 */
function cardChoice(m) {
  const pinned = m.env?.CUDA_VISIBLE_DEVICES ? String(m.env.CUDA_VISIBLE_DEVICES).split(',') : Array.isArray(m.cards) ? m.cards : [];
  const select = /** @type {HTMLSelectElement} */ (el('select', { name: 'card' }));
  const cards = machine?.cards ?? [];
  select.add(new Option('Whichever card the program picks', ''));
  if (m.kind === 'batch') select.add(new Option(cards.length > 1 ? 'Every card at once, sharing the work' : 'Every card fitted, sharing the work', 'all'));
  for (const c of cards) select.add(new Option(`Only the ${cardName(c)}`, c.uuid));
  const kept = m.cards === 'all' ? 'all' : pinned.join(',');
  if (kept && kept !== 'all' && !cards.some((c) => c.uuid === kept)) select.add(new Option(`Pinned to ${kept}`, kept));
  select.value = kept;
  return select;
}

function paintDetail() {
  const box = $('engine-detail');
  if (selected === 'auto') return paintAuto(box);
  if (selected === 'compare') return paintCompare(box);
  const kindOfNew = selected?.startsWith('new:') ? selected.slice(4) : null;
  const engine = kindOfNew ? null : engines?.engines.find((e) => e.id === selected);
  if (!kindOfNew && !engine) {
    box.replaceChildren(el('p', { class: 'note', textContent: 'No voice engine is installed yet. Add one on the left: for most current speech models that means starting the model’s server and giving its address.' }));
    return;
  }

  /** @type {any} */
  const m = kindOfNew ? TEMPLATES[kindOfNew] : engine.manifest;
  const editable = Boolean(kindOfNew) || engine.own;
  const problem = el('p', { class: 'problem', role: 'alert', hidden: true });
  const fail = (err) => {
    problem.hidden = false;
    problem.textContent = err.message ?? String(err);
  };

  // Heading: what it is, whether it can run, where it lives.
  const head = el('header', { class: 'engine-head' }, el('h1', { textContent: kindOfNew ? KIND[kindOfNew].name : engine.name }));
  if (engine) {
    if (engine.description) head.append(el('p', { textContent: engine.description }));
    const state = el('p', { class: engine.status.ok ? 'status ok' : 'status no' }, engine.status.ok ? 'Ready to speak.' : `Cannot run yet. ${engine.status.reason}.`);
    if (!engine.status.ok) {
      // After starting a server or installing what was missing, the user asks again here.
      const again = el('button', { type: 'button', class: 'button', textContent: 'Check again' });
      again.addEventListener('click', () => loadEngines().catch(fail));
      state.append(again);
    }
    head.append(state);
  } else {
    head.append(
      el('p', {
        textContent:
          kindOfNew === 'http-openai'
            ? 'For a model that runs as a server answering POST /v1/audio/speech, which most current speech models provide. Start the server, then give its address here.'
            : kindOfNew === 'batch'
              ? 'For a model that takes a while to load. Rhapsode starts your worker once with the whole list of sentences, and the worker keeps the model in memory. docs/ENGINES.md describes the job file the worker reads.'
              : 'For a fast program that turns one sentence into one sound file. It is run once for each sentence.',
      }),
    );
  }

  // Hearing it, and making it the usual voice.
  let audition = null;
  if (engine) {
    const voice = /** @type {HTMLSelectElement} */ (el('select', { 'aria-label': 'Voice' }));
    for (const v of engine.voices) voice.add(new Option(v.name, v.id));
    if (!engine.voices.length) voice.add(new Option(engine.kind === 'http-openai' ? 'Set by the server' : 'No voices found', ''));
    const usual = engines?.default.asked === engine.id;
    const wanted = [usual && engines?.default.voice, engine.defaultVoice].find((id) => id && engine.voices.some((v) => v.id === id));
    if (wanted) voice.value = wanted;
    const pace = /** @type {HTMLInputElement} */ (el('input', { type: 'range', min: '0.8', max: '1.3', step: '0.05', value: String(usual ? (engines?.default.speed ?? 1) : 1), 'aria-label': 'Pace' }));
    const paceOut = el('output', { textContent: Number(pace.value).toFixed(2) });
    pace.addEventListener('input', () => (paceOut.textContent = Number(pace.value).toFixed(2)));
    const text = /** @type {HTMLTextAreaElement} */ (el('textarea', { rows: 3, value: sampleText, 'aria-label': 'Words to speak' }));
    text.addEventListener('input', () => (sampleText = text.value));
    const heard = el('p', { class: 'hint', 'aria-live': 'polite' });
    const listen = el('button', { type: 'button', class: 'button primary', textContent: 'Hear it', disabled: !engine.status.ok });
    listen.addEventListener('click', async () => {
      problem.hidden = true;
      heard.textContent = '';
      try {
        const said = await hear(listen, { engine: engine.id, voice: voice.value, speed: Number(pace.value), text: text.value });
        if (said) heard.textContent = heardIn(said);
      } catch (err) {
        fail(err);
      }
    });
    const use = el('button', { type: 'button', class: 'button', textContent: 'Use for new videos', disabled: !engine.status.ok });
    use.addEventListener('click', async () => {
      const choice = { engine: engine.id, voice: voice.value, speed: Number(pace.value) };
      try {
        await saveSettings(choice);
        remember(choice);
        await loadEngines();
      } catch (err) {
        fail(err);
      }
    });
    audition = el(
      'section',
      { class: 'audition' },
      el('h3', { textContent: 'Hear it' }),
      text,
      el('div', { class: 'audition-row' }, el('label', { class: 'inline' }, el('span', { textContent: 'Voice' }), voice), el('label', { class: 'inline' }, el('span', { textContent: 'Pace' }), el('span', { class: 'range' }, pace, paceOut))),
      el('div', { class: 'audition-row' }, listen, use, usual && el('span', { class: 'quiet', textContent: 'New videos start with this engine.' })),
      heard,
    );
  }

  // Its settings: the engine.json, as a form.
  const form = /** @type {HTMLFormElement} */ (el('form', { class: 'engine-form' }));
  form.addEventListener('submit', (e) => e.preventDefault());
  if (!editable) {
    const copy = el('button', { type: 'button', class: 'button', textContent: 'Make my own copy to change it' });
    copy.addEventListener('click', () =>
      api(`/api/engines/${engine.id}/copy`, {})
        .then(loadEngines)
        .catch(fail),
    );
    form.append(el('p', { class: 'hint lead' }, 'This engine comes with Rhapsode and is shown as it is. Your own copy takes its place and can be changed. '), copy);
  }
  const set = /** @type {HTMLFieldSetElement} */ (el('fieldset', { disabled: !editable }));
  if (kindOfNew) form.append(el('h3', { textContent: 'Describe it' }), set);
  else {
    const settings = el('details', { class: 'engine-settings', open: editable }, el('summary', { textContent: 'Settings' }));
    if (form.firstChild) settings.append(...form.childNodes);
    settings.append(set);
    form.append(settings);
  }
  set.append(field('Name', input('name', m.name, { placeholder: 'Shown in the studio' })), field('Description', input('description', m.description)));
  if (m.kind === 'http-openai') {
    set.append(field('Address of the server', input('baseUrl', m.baseUrl, { placeholder: 'http://127.0.0.1:8880' })), field('Model', input('model', m.model), 'The name the server knows the model by. Leave empty when the server has only one.'));
  } else {
    set.append(
      field(
        'Program and its arguments, one a line',
        area('command', (m.command ?? []).join('\n'), Math.max(4, (m.command ?? []).length + 1), { class: 'mono' }),
        m.kind === 'batch' ? 'Put {job} where the job file goes. {engineDir} is this engine’s folder.' : 'Put {out} where the sound file goes. Also understood: {voice.id}, {voice.path}, {speed}, {inverseSpeed}, {options.name}, {engineDir}.',
      ),
      field('Folder to run it in', input('cwd', m.cwd, { placeholder: 'Any folder' })),
    );
    if (m.kind === 'command') {
      const how = /** @type {HTMLSelectElement} */ (el('select', { name: 'input' }));
      how.add(new Option('On its standard input', 'stdin'));
      how.add(new Option('In place of {text} in the arguments', 'arg'));
      how.value = m.input === 'arg' ? 'arg' : 'stdin';
      set.append(field('The sentence reaches the program', how));
    }
  }
  set.append(
    field('Voices, one a line: the id, then a comma and a name', area('voices', (m.voices ?? []).map((v) => (v.name && v.name !== v.id ? `${v.id}, ${v.name}` : v.id)).join('\n'), Math.min(8, Math.max(2, (m.voices ?? []).length + 1)), { class: 'mono' })),
    field('Or find voices as files', input('glob', m.voicesFrom?.glob, { placeholder: '~/voices/*.onnx' }), 'Each matching file is a voice, named by the part the * stands for. Its path is {voice.path}.'),
    field('Voice chosen first', input('defaultVoice', m.defaultVoice)),
    field('Graphics card', cardChoice(m), machine?.error ? `The cards cannot be listed now. ${machine.error}` : m.kind === 'batch' ? 'With every card chosen, each card runs its own copy of the worker and they share the sentences.' : 'With two cards fitted, a voice model can be kept on one while the other stays free.'),
    field('Graphics memory it needs, in GB', input('memory', m.memoryMiB ? (m.memoryMiB / 1024).toFixed(1).replace(/\.0$/, '') : '', { inputMode: 'decimal', placeholder: 'Not checked' }), 'An engine that needs more than any card has is shown as not ready.'),
    ...(m.kind === 'batch' ? [] : [field('Sentences spoken at once', input('parallel', m.parallel ?? '', { inputMode: 'numeric', placeholder: m.kind === 'command' ? '3' : '1' }), m.kind === 'command' ? 'A program on the processor gains up to the number of cores it leaves free.' : 'A server that batches requests, such as vLLM, is quicker with several.')]),
    field('Rank', input('rank', m.rank ?? '', { inputMode: 'decimal', placeholder: '0' }), 'Automatic chooses the highest ranked engine that can run. 0 is never chosen automatically.'),
  );
  const more = el('details', { class: 'more-settings' }, el('summary', { textContent: 'More' }));
  more.append(
    field('Must exist before it can run, one a line', area('requires', (m.requires ?? []).join('\n'), 2, { class: 'mono' }), 'Programs or files. A name without a slash is looked for on the PATH.'),
    field('Command that shows it can run now, one argument a line', area('check', (m.check ?? []).join('\n'), 2, { class: 'mono' })),
    field('Extra settings, as JSON', area('options', JSON.stringify(m.options ?? {}, null, 2), 5, { class: 'mono' }), m.kind === 'http-openai' ? 'Sent with every request. Where a server’s own fields go, such as a reference recording for a cloned voice.' : 'Handed to the program. Changing one makes new audio.'),
  );
  if (m.kind === 'http-openai') more.append(field('Request headers, as JSON', area('headers', JSON.stringify(m.headers ?? {}, null, 2), 2, { class: 'mono' })));
  set.append(more);

  if (editable) {
    const value = (name) => /** @type {HTMLInputElement | null} */ (form.elements.namedItem(name))?.value ?? '';
    const linesOf = (name) => value(name).split('\n').map((s) => s.trim()).filter(Boolean);
    const json = (name, label) => {
      try {
        return JSON.parse(value(name).trim() || '{}');
      } catch (err) {
        throw new Error(`${label} are not valid JSON. ${/** @type {Error} */ (err).message}`);
      }
    };
    const collect = () => {
      /** @type {any} */
      const out = { name: value('name'), description: value('description'), kind: m.kind };
      if (m.kind === 'http-openai') {
        Object.assign(out, { baseUrl: value('baseUrl'), model: value('model') });
        const headers = json('headers', 'The request headers');
        if (Object.keys(headers).length) out.headers = headers;
      } else {
        Object.assign(out, { command: linesOf('command'), cwd: value('cwd') });
        if (m.kind === 'command') out.input = value('input');
      }
      // A voice keeps whatever else its entry held (a file path, a reference recording).
      const before = new Map((m.voices ?? []).map((v) => [v.id, v]));
      const voices = linesOf('voices').map((line) => {
        const comma = line.indexOf(',');
        const id = (comma === -1 ? line : line.slice(0, comma)).trim();
        return { ...(before.get(id) ?? {}), id, name: (comma === -1 ? '' : line.slice(comma + 1).trim()) || id };
      });
      if (voices.length) out.voices = voices;
      if (value('glob').trim()) out.voicesFrom = { glob: value('glob').trim() };
      out.defaultVoice = value('defaultVoice');
      if (m.pace) out.pace = m.pace;
      if (m.lexicon) out.lexicon = m.lexicon;
      const env = { ...(m.env ?? {}) };
      delete env.CUDA_VISIBLE_DEVICES;
      // Cards a worker may share are its `cards`; a program or server is kept to one by its environment.
      const card = value('card');
      if (card === 'all') out.cards = 'all';
      else if (card && m.kind === 'batch') out.cards = card.split(',');
      else if (card) env.CUDA_VISIBLE_DEVICES = card;
      const numberIn = (name, label) => {
        const text = value(name).trim().replace(',', '.');
        if (text && !(Number(text) >= 0)) throw new Error(`${label} must be a number.`);
        return text ? Number(text) : undefined;
      };
      const memory = numberIn('memory', 'The graphics memory');
      const rank = numberIn('rank', 'The rank');
      if (memory) out.memoryMiB = Math.round(memory * 1024);
      if (rank !== undefined) out.rank = rank;
      const parallel = m.kind === 'batch' ? undefined : numberIn('parallel', 'How many sentences at once');
      if (parallel) out.parallel = Math.round(parallel);
      Object.assign(out, { env, requires: linesOf('requires'), check: linesOf('check'), options: json('options', 'The extra settings') });
      return out;
    };

    // Hear it is the filled button of an engine's page, so saving its settings is outlined. A new
    // engine has nothing to hear yet, and adding it is the one thing its page is for.
    const save = el('button', { type: 'button', class: kindOfNew ? 'button primary' : 'button', textContent: kindOfNew ? 'Add this engine' : 'Save' });
    const saved = el('span', { class: 'quiet', 'aria-live': 'polite' });
    save.addEventListener('click', async () => {
      problem.hidden = true;
      try {
        const { id } = await api('/api/engines', { id: engine?.id ?? '', manifest: collect() });
        selected = id;
        await loadEngines();
        const note = $('engine-detail').querySelector('.saved');
        if (note) note.textContent = 'Saved.';
      } catch (err) {
        fail(err);
      }
    });
    saved.classList.add('saved');
    const row = el('div', { class: 'form-actions' }, save);
    if (kindOfNew) {
      const cancel = el('button', { type: 'button', class: 'button', textContent: 'Cancel' });
      cancel.addEventListener('click', () => select(null));
      row.append(cancel);
    } else {
      // Removing asks once more, here on the page; the folder goes to the wastebasket.
      const remove = el('button', { type: 'button', class: 'quiet-button', textContent: 'Remove this engine' });
      remove.addEventListener('click', () => {
        const yes = el('button', { type: 'button', class: 'quiet-button danger', textContent: 'Move it to the wastebasket' });
        const no = el('button', { type: 'button', class: 'quiet-button', textContent: 'Keep it' });
        const ask = el('span', { class: 'ask' }, yes, no);
        remove.replaceWith(ask);
        no.addEventListener('click', () => ask.replaceWith(remove));
        yes.addEventListener('click', () =>
          api(`/api/engines/${engine.id}/remove`, {})
            .then(loadEngines)
            .catch(fail),
        );
      });
      row.append(remove);
    }
    row.append(saved);
    set.append(row);
  }

  box.replaceChildren(...[head, problem, audition, engine && facts(engine), form].filter(Boolean));
}

const heardIn = (said) => (said.cached ? `${said.seconds.toFixed(1)} s of speech, kept from before.` : `${said.seconds.toFixed(1)} s of speech, made in ${span(said.tookSec)}: ${(said.seconds / Math.max(0.1, said.tookSec)).toFixed(1)} × real time, with the model’s loading counted.`);

/** What an engine is and where it runs, in words. */
function facts(engine) {
  const m = engine.manifest;
  const cards = machine?.cards ?? [];
  const pinned = m.env?.CUDA_VISIBLE_DEVICES ? [String(m.env.CUDA_VISIBLE_DEVICES)] : Array.isArray(m.cards) ? m.cards : [];
  const named = pinned.map((p) => cards.find((c) => c.uuid === p || String(c.index) === p)).map((c, i) => (c ? cardName(c) : pinned[i]));
  const where = m.cards === 'all' ? `Every card (${cards.length || 'none'} fitted now), sharing the work` : named.length ? named.join(', ') : m.memoryMiB || (m.check ?? []).includes('nvidia-smi') ? 'Whichever card the program picks' : 'No card asked for';
  const open = el('button', { type: 'button', class: 'quiet-button', textContent: 'Open folder' });
  open.addEventListener('click', () => api('/api/reveal', { path: engine.folder }).catch(() => {}));
  const rows = [
    ['How it runs', KIND[engine.kind]?.name ?? engine.kind],
    ['Runs on', where],
    m.memoryMiB && ['Graphics memory', `Needs ${gb(m.memoryMiB)}`],
    ['Automatic', !engine.rank ? 'Never chosen automatically' : `Rank ${engine.rank}; the highest that can run is chosen`],
    ['Voices', engine.voices.length ? `${engine.voices.length}` : engine.kind === 'http-openai' ? 'Set by the server' : 'None found'],
  ].filter(Boolean);
  const dl = el('dl', { class: 'facts-list' });
  for (const [k, v] of rows) dl.append(el('dt', { textContent: k }), el('dd', { textContent: v }));
  dl.append(el('dt', { textContent: 'Folder' }), el('dd', {}, el('span', { class: 'path', textContent: tilde(engine.folder) + ' ' }), open));
  return el('section', {}, el('h3', { textContent: 'About it' }), dl);
}

// ───────────────────────────── Automatic ─────────────────────────────

function paintAuto(box) {
  const best = engineOf('auto');
  const usual = engines?.default.asked === 'auto';
  const use = el('button', { type: 'button', class: 'button', textContent: 'Use for new videos', disabled: usual });
  const problem = el('p', { class: 'problem', role: 'alert', hidden: true });
  use.addEventListener('click', async () => {
    const choice = { engine: 'auto', voice: '', speed: engines?.default.speed ?? 1 };
    try {
      await saveSettings(choice);
      remember(choice);
      await loadEngines();
    } catch (err) {
      problem.hidden = false;
      problem.textContent = /** @type {Error} */ (err).message;
    }
  });
  const order = [...(engines?.engines ?? [])].filter((e) => e.rank > 0).sort((a, b) => b.rank - a.rank);
  const list = el('ol', { class: 'auto-list' });
  order.forEach((e, i) => {
    const chosen = e.id === best?.id;
    list.append(el('li', {}, el('span', { class: 'quiet', textContent: String(i + 1) }), el('b', { textContent: e.name }), el('span', { class: e.status.ok ? '' : 'no', textContent: chosen ? 'Chosen now' : e.status.ok ? 'Ready, if those above cannot run' : `Cannot run. ${e.status.reason}.` })));
  });
  box.replaceChildren(
    el('header', { class: 'engine-head' }, el('h1', { textContent: 'Automatic' }), el('p', { textContent: 'Each time something is narrated, the highest ranked voice that can run on this machine is used. A better voice added later is taken up without changing anything here.' }), el('p', { class: best ? 'status ok' : 'status no', textContent: best ? `${best.name} speaks now.` : `No engine can run. ${engines?.auto.problem ?? ''}` })),
    el('div', { class: 'audition-row' }, use, usual && el('span', { class: 'quiet', textContent: 'New videos start with this.' })),
    problem,
    el('section', {}, el('h3', { textContent: 'In order' }), list),
  );
}

// ───────────────────────────── Comparing voices ─────────────────────────────

/** The voices being compared; kept while this window is open. @type {{ engine: string, voice: string }[] | null} */
let slots = null;

function paintCompare(box) {
  const ready = (engines?.engines ?? []).filter((e) => e.status.ok).sort((a, b) => b.rank - a.rank);
  slots ??= [0, 1, 2].map((i) => ({ engine: (ready[i] ?? ready[0])?.id ?? 'auto', voice: '' }));
  const text = /** @type {HTMLTextAreaElement} */ (el('textarea', { rows: 3, value: sampleText, 'aria-label': 'Words to speak' }));
  text.addEventListener('input', () => (sampleText = text.value));
  const problem = el('p', { class: 'problem', role: 'alert', hidden: true });
  const rows = slots.map((slot, i) => {
    const engine = /** @type {HTMLSelectElement} */ (el('select', { 'aria-label': `Engine ${'ABC'[i]}` }));
    fillEngines(engine, slot.engine);
    const voice = /** @type {HTMLSelectElement} */ (el('select', { 'aria-label': `Voice ${'ABC'[i]}` }));
    fillVoiceList(voice, engine.value, slot.voice);
    const heard = el('span', { class: 'hint', 'aria-live': 'polite' });
    const listen = /** @type {HTMLButtonElement} */ (el('button', { type: 'button', class: 'button', textContent: `Hear ${'ABC'[i]}` }));
    const keep = () => {
      slot.engine = engine.value;
      slot.voice = voice.value;
      const e = engineOf(engine.value);
      listen.disabled = !e?.status.ok;
      heard.textContent = e && !e.status.ok ? `Cannot run. ${e.status.reason}.` : '';
    };
    engine.addEventListener('change', () => {
      fillVoiceList(voice, engine.value, '');
      keep();
    });
    voice.addEventListener('change', keep);
    listen.addEventListener('click', async () => {
      problem.hidden = true;
      try {
        const said = await hear(listen, { engine: engine.value, voice: voice.value, speed: engines?.default.speed ?? 1, text: text.value });
        if (said) heard.textContent = heardIn(said).replace(', with the model’s loading counted', '');
      } catch (err) {
        problem.hidden = false;
        problem.textContent = /** @type {Error} */ (err).message;
      }
    });
    keep();
    return el('div', { class: 'slot' }, el('b', { textContent: 'ABC'[i] }), engine, voice, listen, heard);
  });
  box.replaceChildren(
    el('header', { class: 'engine-head' }, el('h1', { textContent: 'Compare voices' }), el('p', { textContent: 'The same words in up to three voices. Each is made once and kept, so it can be heard again at once.' })),
    el('section', { class: 'audition' }, text),
    problem,
    el('section', { class: 'slots' }, ...rows),
  );
}
document.addEventListener('rhapsode:compare', () => select('compare'));

// ───────────────────────────── The graphics cards ─────────────────────────────

/** Each card by itself: memory is never added up across cards, because a model has to fit on one. */
function paintCards() {
  const list = $('cards');
  list.replaceChildren();
  for (const c of machine?.cards ?? []) {
    const bar = el('i', {});
    bar.style.width = `${(c.usedMiB / c.memoryMiB) * 100}%`;
    list.append(el('li', {}, el('span', { textContent: c.name.replace(/^NVIDIA /, '') }), el('div', { class: 'meter' }, bar), el('span', { class: 'quiet', textContent: `${gb(c.usedMiB)} of ${gb(c.memoryMiB)} in use, ${c.busy}% busy` })));
  }
  if (!machine?.cards.length) list.append(el('li', {}, el('span', { class: machine?.error ? 'no' : 'quiet', textContent: machine?.error ? `None can be used. ${machine.error}` : 'None found.' })));
  $('cards-note').hidden = !machine?.note;
  $('cards-note').textContent = machine?.note ?? '';
}
let watching = 0;
async function watchCards() {
  clearTimeout(watching);
  machine = await api('/api/cards').catch(() => machine);
  paintCards();
  if (!$('voices').hidden) watching = window.setTimeout(watchCards, 4000);
}

// ───────────────────────────── Around the list ─────────────────────────────

for (const button of /** @type {NodeListOf<HTMLElement>} */ ($('voices').querySelectorAll('[data-add]'))) button.addEventListener('click', () => select(`new:${button.dataset.add}`));
$('engines-folder').addEventListener('click', () => api('/api/reveal', { place: 'engines' }).catch(() => {}));
$('lexicon-open-2').addEventListener('click', () => document.dispatchEvent(new CustomEvent('rhapsode:lexicon')));

onEngines(() => !$('voices').hidden && paint());
onView('voices', async () => {
  document.title = 'Voices';
  if (!machine) await watchCards();
  else watchCards();
  await loadEngines();
});

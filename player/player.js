// @ts-check
/**
 * The player draws a `Plan` at a time t.
 *
 * It is a pure function of (plan, t): `seek(t)` computes every opacity, offset and size from t
 * and writes them to the page. There is no clock in here and no CSS animation, so:
 *   - the preview scrubs and plays by calling seek with the audio's time;
 *   - the exporter calls seek for each frame and takes a picture;
 *   - two frames that would look the same have the same `signature`, which lets the exporter
 *     skip drawing them twice (most of a narrated document is held frames).
 *
 * The look comes from the plan and from the theme it names: a stylesheet, loaded after the
 * stage's own. A theme has no script, and what it styles are the custom properties written here
 * (--o, --lit, --rise, --a, --grow, --draw), so every theme keeps the rule above.
 *
 * Exposed as `window.rhapsode`: { ready, duration, fps, seek(t), signatureAt(t), nextChange(frame, last), pack() }.
 */

import { engraving } from './engraving.js';
import { compose, fitTitle, preparePlot, traceAnimation } from './composition.js';
import { pack } from './pack.js';

/** @typedef {import('../src/types').Plan} Plan */

/** Seconds and levels that set the feel of the motion. */
const MOTION = {
  /** A part appears this long before its first word. */
  lead: 0.1,
  partIn: 0.42,
  partOut: 0.7,
  sceneIn: 0.5,
  sceneOut: 0.4,
  scroll: 0.75,
  scrollLead: 0.3,
  /** A figure moves aside this long before the text beside it begins, and takes this long. */
  pinLead: 0.75,
  pin: 0.8,
  staff: 0.38,
  /** Title scenes: staff line, then words one after another. */
  titleStaff: 0.9,
  titleWordGap: 0.055,
  titleWord: 0.62,
  /** A piece of an equation or a diagram arriving, and a figure being uncovered. */
  piece: 0.4,
  draw: 1.3,
};

/**
 * Where the reading column keeps the part being read, in pixels from the top of the view. The
 * part being read is brought to `rest`, a little above the middle of the stage, so the eye stays
 * where it is and what has been read moves up and away. `floor` is the lowest line still drawn at
 * full strength: the view's mask in player.css fades out over the 90 pixels below it.
 */
const BAND = { top: 150, rest: 300, bottom: 700, floor: 744, viewHeight: 834 };

/** The room a diagram may take when it has the stage to itself, as left, top, width and height. */
const DIAGRAM_BOX = [110, 136, 1700, 830];
/** A diagram is drawn with labels of 22 px; on the stage they are never made larger than about 34 px. */
const DIAGRAM_LARGEST = 1.55;

/**
 * The user's look settings as numbers (src/direct/look.js). A plan made without them is drawn
 * with these.
 * @type {import('../src/types').Look}
 */
let look = { theme: '', size: 1, face: 'theme', from: 222, span: 216, chroma: 0.105, light: 0.84, ahead: 0, dim: [0.58, 0.72, 0.86], rail: true, head: true, under: 'facts', underWords: '' };

/** Blocks that are looked at, not read. */
const DISPLAY = new Set(['figure', 'diagram', 'math', 'code', 'table']);
/** Of those, the ones that stay at full strength while the sentence after them is spoken: it is usually about them. */
const HELD = new Set(['figure', 'diagram', 'math', 'code']);

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ease = (x) => 1 - Math.pow(1 - clamp01(x), 3);
const easeInOut = (x) => {
  const c = clamp01(x);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
};
const q = (x) => Math.round(x * 100) / 100;

const stage = /** @type {HTMLElement} */ (document.getElementById('stage'));

/**
 * @typedef {Object} PartState
 * @property {number} from   When the part starts to appear.
 * @property {number} until  When the next part starts to appear.
 * @property {number} rest   When it starts to dim: `until`, or later for a block that is still being talked about.
 * @property {number} end    When the voice has finished it, or its silence is over.
 * @property {HTMLElement[]} els
 * @property {number} top    Top of the part inside the flow, in pixels.
 * @property {number} height
 * @property {number} dim    Opacity once read.
 * @property {number} lastO  Last opacity written, to skip unchanged writes.
 * @property {number} lastL
 */

/**
 * @typedef {Object} SceneState
 * @property {import('../src/types').Scene} scene
 * @property {HTMLElement} el
 * @property {PartState[]} parts
 * @property {{ node: HTMLElement, part: PartState }[]} follow  Containers that fade in with a part and stay.
 * @property {{ t0: number, from: number, to: number }[]} scrollTrack
 * @property {{ t0: number, a: [number, number], b: [number, number] }[]} staffTrack
 * @property {HTMLElement | null} flow
 * @property {HTMLElement | null} staff
 * @property {{ el: HTMLElement, name: string, at: number, length: number }[]} reveals  A title scene's pieces: each arrives `at` seconds into the scene.
 * @property {Anim[]} anims  What moves inside a part while it is on show.
 * @property {{ el: HTMLElement, part: PartState, from: number[], to: number[], moves: number } | null} pin  The figure of a figure scene: its box alone and beside the text, as left, top, width and height, and when it starts to move.
 * @property {number} titleLength  Seconds a title scene's entrance takes.
 */

/**
 * Something that moves inside a part: an equation arriving piece by piece, a figure being
 * uncovered, a diagram being built. `key(t)` is equal for two times exactly when it looks the same
 * at both, and `draw(t)` writes that state to the page.
 * @typedef {{ from: number, to: number, key: (t: number) => string, draw: (t: number) => void }} Anim
 */

/** @type {SceneState[]} */
let scenes = [];
/** @type {Plan} */
let plan;
/** @type {HTMLElement[]} */
let railFills = [];
let railWidths = [];
let active = -1;

function build() {
  stage.style.width = plan.stage.width + 'px';
  stage.style.height = plan.stage.height + 'px';
  for (const [name, value] of [['--k', look.size], ['--from', look.from], ['--span', look.span], ['--chroma', look.chroma], ['--light', look.light]]) stage.style.setProperty(name, String(value));
  stage.classList.toggle('sans', look.face === 'sans');
  stage.classList.toggle('serif', look.face === 'serif');
  stage.classList.toggle('no-head', !look.head);
  const directed = look.composition === 'scenes';
  stage.classList.toggle('directed', directed);
  stage.dataset.theme = look.theme;
  stage.classList.toggle('monochrome', look.chroma === 0);
  const firstChapter = plan.scenes[0]?.kind === 'title' && plan.scenes[0].role === 'document' ? 1 : 0;
  const cards = plan.scenes.filter((s) => s.kind === 'title' && s.role === 'chapter');

  for (const scene of plan.scenes) {
    const el = document.createElement('div');
    el.className = `scene ${scene.kind}${scene.kind === 'title' ? ' ' + scene.role : ''}`;
    el.style.setProperty('--h', String(plan.chapters[scene.chapter]?.hue ?? 0));
    /** @type {SceneState} */
    const state = { scene, el, parts: [], follow: [], scrollTrack: [], staffTrack: [], flow: null, staff: null, reveals: [], anims: [], titleLength: 0, pin: null };

    if (scene.kind === 'title') {
      const chapter = scene.role === 'chapter';
      const numeral = chapter && scene.number ? `<div class="numeral">${scene.number}</div>` : '';
      const kicker = !chapter && look.under !== 'none' ? `<div class="kicker"></div>` : '';
      // A chapter's card says where it stands among the others; the document's lists them.
      const place = cards.indexOf(scene);
      const where = chapter && cards.length > 1
        ? `<div class="where">${cards.length <= 24 ? cards.map((c, k) => `<i${k <= place ? ' class="on"' : ''} style="--h:${plan.chapters[c.chapter]?.hue ?? 0}"></i>`).join('') : ''}<span>${place + 1} of ${cards.length}</span></div>`
        : '';
      const note = chapter && scene.note ? `<div class="note">${scene.note}</div>` : '';
      const parts = !chapter && cards.length > 1 && cards.length <= 12 ? `<ol class="parts${cards.length > 6 ? ' two' : ''}">${cards.map((c, k) => `<li style="--h:${plan.chapters[c.chapter]?.hue ?? 0}"><i>${k + 1}</i><span></span></li>`).join('')}</ol>` : '';
      el.innerHTML = `<div class="staff"></div><div class="frame">${numeral}<h1>${scene.html}</h1>${kicker}${where}${note}${parts}</div>`;
      if (directed && look.theme === 'nocturne') {
        el.insertAdjacentHTML('afterbegin', engraving(plan.title + plan.chapters[scene.chapter].title, 'orbit-' + scenes.length, look.chroma > 0 && look.from === 222));
      }
      const under = el.querySelector('.kicker');
      if (under) under.textContent = look.under === 'words' ? look.underWords : kickerText();
      el.querySelectorAll('.parts span').forEach((span, k) => (span.textContent = plan.chapters[cards[k].chapter]?.title ?? ''));
      splitWords(/** @type {HTMLElement} */ (el.querySelector('h1')));

      // Everything on a card arrives in turn: the rule, the numeral, the words, then the small lines.
      const one = (selector) => /** @type {HTMLElement | null} */ (el.querySelector(selector));
      const reveal = (node, at, length, name = '--a') => node && state.reveals.push({ el: node, name, at, length });
      const words = /** @type {HTMLElement[]} */ ([...el.querySelectorAll('.word')]);
      // The rule's growth is set on the card itself, so a theme can draw its own rule from it.
      reveal(el, 0, MOTION.titleStaff, '--grow');
      reveal(one('.numeral'), 0, 0.7);
      words.forEach((word, k) => reveal(word, 0.15 + k * MOTION.titleWordGap, MOTION.titleWord));
      const after = 0.5 + words.length * MOTION.titleWordGap;
      reveal(one('.kicker'), after, 0.7);
      reveal(one('.where'), after, 0.7);
      reveal(one('.note'), after + 0.2, 0.7);
      el.querySelectorAll('.parts li').forEach((li, k) => reveal(/** @type {HTMLElement} */ (li), after + 0.3 + k * 0.07, 0.6));
      state.titleLength = Math.max(...state.reveals.map((r) => r.at + r.length)) + 0.1;
    } else {
      if (directed) el.dataset.kind = (scene.items.find(item => !['paragraph', 'heading'].includes(item.kind)) ?? scene.items[0]).kind;
      const figure = scene.kind === 'figure';
      el.innerHTML =
        `<div class="head"></div>` +
        (figure ? `<div class="pin">${scene.items[0].html}</div>` : '') +
        `<div class="view"><div class="flow"><div class="staff"></div>` +
        scene.items.slice(figure ? 1 : 0).map((item) => item.html).join('') +
        `</div></div>`;
      /** @type {HTMLElement} */ (el.querySelector('.head')).textContent = scene.head;
      if (directed) {
        const index = document.createElement('span');
        index.className = 'folio';
        index.textContent = String(scene.chapter + 1 - firstChapter).padStart(2, '0');
        if (scene.chapter >= firstChapter && !/^(?:(?:part|chapter|section|unit|module)\s+)?\d+\b/i.test(scene.head)) el.querySelector('.head')?.prepend(index);
      }
      state.flow = el.querySelector('.flow');
      state.staff = el.querySelector('.flow .staff');
      /** @type {HTMLElement} */ (state.flow).style.paddingTop = BAND.rest + 'px';
    }
    stage.appendChild(el);
    scenes.push(state);
  }

  if (!look.rail) return;
  const rail = document.createElement('div');
  rail.id = 'rail';
  plan.chapters.forEach((chapter, i) => {
    const end = plan.chapters[i + 1]?.start ?? plan.duration;
    const seg = document.createElement('div');
    seg.className = 'seg';
    seg.style.flex = `${Math.max(end - chapter.start, 0.001)} 0 0`;
    seg.style.setProperty('--h', String(chapter.hue));
    seg.appendChild(document.createElement('i'));
    rail.appendChild(seg);
  });
  stage.appendChild(rail);
  railFills = [...rail.querySelectorAll('i')];
}

function kickerText() {
  const minutes = Math.max(1, Math.round(plan.duration / 60));
  const parts = plan.scenes.filter((s) => s.kind === 'title' && s.role === 'chapter').length;
  const seconds = Math.ceil(plan.duration);
  const length = look.composition === 'scenes'
    ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
    : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  return parts > 1 ? `${parts} parts, ${length}` : length;
}

/** Wraps each word of a title in a span so the words can arrive one after another. */
function splitWords(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  /** @type {Text[]} */
  const texts = [];
  while (walker.nextNode()) texts.push(/** @type {Text} */ (walker.currentNode));
  for (const node of texts) {
    if (node.parentElement?.closest('.katex')) continue;
    const frag = document.createDocumentFragment();
    for (const piece of (node.nodeValue ?? '').split(/(\s+)/)) {
      if (!piece) continue;
      if (/^\s+$/.test(piece)) frag.appendChild(document.createTextNode(' '));
      else {
        const span = document.createElement('span');
        span.className = 'word';
        span.textContent = piece;
        frag.appendChild(span);
      }
    }
    node.replaceWith(frag);
  }
  for (const k of root.querySelectorAll('.katex')) k.classList.add('word');
}

/**
 * Equations, tables and listings wider than the column are made to fit before anything is
 * measured: a table or listing first takes the free space to the right of the column; then it is
 * set smaller; then, past the size that can still be read, it runs onto more lines.
 */
function fit() {
  const SMALLEST = 0.62;
  const WIDER = 250;
  for (const block of /** @type {NodeListOf<HTMLElement>} */ (stage.querySelectorAll('.b-math, .b-table, .b-code:not(.b-diagram)'))) {
    let room = /** @type {HTMLElement} */ (block.parentElement).clientWidth;
    const wide = () => {
      const inner = block.matches('.b-math') ? block.querySelector('.katex-html') : block;
      if (!inner) return block.scrollWidth;
      // KaTeX sets an equation as pieces side by side; its own box may be narrower than they are.
      let left = Infinity;
      let right = -Infinity;
      for (const node of [inner, ...inner.querySelectorAll('.base, .tag > *, code')]) {
        const r = node.getBoundingClientRect();
        if (!r.width) continue;
        left = Math.min(left, r.left);
        right = Math.max(right, r.right, r.left + node.scrollWidth);
      }
      return right - left;
    };
    let need = wide();
    if (need <= room + 1) continue;
    if (!block.matches('.b-math') && block.parentElement?.matches('.flow')) {
      room += Math.min(WIDER, Math.max(0, 1830 - block.getBoundingClientRect().left - room));
      block.style.width = `${room}px`;
      need = wide();
      if (need <= room + 1) continue;
    }
    block.classList.add('fitted');
    const size = parseFloat(getComputedStyle(block).fontSize);
    const set = (scale) => (block.style.fontSize = `${(size * scale).toFixed(2)}px`);
    const scale = room / need;
    if (scale >= SMALLEST) {
      set(scale * 0.995);
      continue;
    }
    block.classList.add('wrapped');
    set(0.86);
    need = wide();
    if (need <= room + 1) continue;
    set(Math.max(0.56, (0.86 * room) / need));
    // Only words too long for any line are cut, and only when nothing else is left.
    if (wide() > room + 1) block.classList.add('cut');
  }
}

/** Reads positions from the laid-out page and works out each scene's scroll and staff paths. */
function measure() {
  for (const state of scenes) {
    const { scene, el } = state;
    el.style.opacity = '1';
    if (scene.kind === 'title') {
      // The rule stands beside the title and the lines that belong to it, not the list under them.
      const frame = /** @type {HTMLElement} */ (el.querySelector('.frame'));
      fitTitle(el);
      const beside = /** @type {HTMLElement[]} */ ([...frame.children]).filter((c) => !c.matches('.parts, .note'));
      const first = beside[0];
      const last = beside[beside.length - 1];
      const staff = /** @type {HTMLElement} */ (el.querySelector('.staff'));
      staff.style.top = first.offsetTop + 8 + 'px';
      staff.style.height = last.offsetTop + last.offsetHeight - first.offsetTop - 16 + 'px';
      el.style.opacity = '0';
      continue;
    }

    const flow = /** @type {HTMLElement} */ (state.flow);
    const composed = look.composition === 'scenes' && scene.kind === 'column';
    let fixed = false;
    if (composed) {
      const blocks = [...flow.querySelectorAll(':scope > .b')];
      const blockHeight = () => blocks.at(-1).getBoundingClientRect().bottom - blocks[0].getBoundingClientRect().top;
      if (blockHeight() > BAND.floor - BAND.top && el.classList.contains('illustrated')) {
        el.classList.remove('illustrated');
        el.querySelectorAll('.trace').forEach(node => node.remove());
      }
      const height = blockHeight();
      // Keep a short composition still. This prevents the preceding line jumping
      // off screen when a new list item or supporting sentence comes in.
      fixed = height <= BAND.floor - BAND.top;
      if (fixed) {
        flow.style.paddingTop = Math.round((BAND.viewHeight - height) / 2) + 'px';
        el.classList.add('fixed');
      } else {
        el.classList.remove('comparison');
      }
    }
    const flowBox = flow.getBoundingClientRect();
    const items = scene.kind === 'figure' ? scene.items.slice(1) : scene.items;
    if (scene.kind === 'figure') measurePin(state, scene);
    const order = items.flatMap((item) => item.parts);
    order.forEach((part, i) => {
      const els = /** @type {HTMLElement[]} */ ([...flow.querySelectorAll(`[data-u="${CSS.escape(part.u)}"]`)]);
      let top = Infinity;
      let bottom = -Infinity;
      for (const node of els) {
        for (const r of node.getClientRects()) {
          top = Math.min(top, r.top);
          bottom = Math.max(bottom, r.bottom);
        }
      }
      if (top === Infinity) top = bottom = flowBox.top;
      const next = order[i + 1];
      state.parts.push({
        from: part.start - MOTION.lead,
        until: next ? next.start - MOTION.lead : Infinity,
        rest: next ? next.start - MOTION.lead : Infinity,
        end: part.end,
        els,
        top: top - flowBox.top,
        height: bottom - top,
        dim: look.dim[els[0]?.matches('.b-figure') ? 2 : els[0]?.matches('.b-math, .b-code') ? 1 : 0],
        lastO: -1,
        lastL: -1,
      });
    });

    for (const entry of /** @type {NodeListOf<HTMLElement>} */ (el.querySelectorAll('.terms [data-cue]'))) {
      const part = state.parts.find(p => p.els.some(e => e.dataset.u === entry.dataset.cue));
      if (part) part.els.push(entry);
    }

    for (const node of flow.querySelectorAll('[data-follow]')) {
      const id = /** @type {HTMLElement} */ (node).dataset.follow;
      const part = state.parts.find((p) => p.els.some((e) => e.dataset.u === id));
      if (part) state.follow.push({ node: /** @type {HTMLElement} */ (node), part });
    }

    // Which block each part belongs to, so the text after a picture can keep the picture in view.
    const where = items.flatMap((item, k) => item.parts.map(() => k));
    const firstPart = items.map((_, k) => where.indexOf(k));

    // An equation, figure, diagram or listing stays at full strength while the sentence after it
    // is spoken, when that sentence is prose: "where m is the mass" is about the line above it.
    items.forEach((item, k) => {
      const mine = state.parts[firstPart[k]];
      const after = items[k + 1] && !DISPLAY.has(items[k + 1].kind) ? state.parts[firstPart[k + 1]] : null;
      if (mine && after && HELD.has(item.kind)) mine.rest = after.until;
    });

    // Each part is brought to the rest line as it begins, so the eye stays in one place.
    let scroll = 0;
    let staff = /** @type {[number, number]} */ ([state.parts[0]?.top ?? 0, 0]);
    for (const [i, p] of state.parts.entries()) {
      const k = where[i];
      const y = p.top - scroll;
      const place = (height) => p.top - Math.max(BAND.top, Math.min(BAND.rest, (BAND.viewHeight - height) / 2));
      let target = place(p.height);
      if (items[k].kind === 'table') {
        // A table is placed once, whole when it fits, and its rows are read where they stand.
        const last = state.parts[where.lastIndexOf(k)];
        if (i === firstPart[k]) target = place(last.top + last.height - p.top);
        else if (y + p.height <= BAND.bottom && y >= BAND.top) target = scroll;
      }
      // A figure, equation, table or listing just above stays on screen while the block
      // after it is read, for as long as both fit: that block is usually about it. When they
      // do not fit, the page moves only as far as the sentence needs, provided the lower
      // third of the figure is still at full strength; its top fades under the mask.
      const above = k > 0 && DISPLAY.has(items[k - 1].kind) ? state.parts[firstPart[k - 1]] : null;
      if (above) {
        const least = p.top + p.height - BAND.floor;
        if (p.top + p.height - above.top <= BAND.floor - BAND.top) target = above.top - BAND.top;
        else if (above.top + (above.height * 2) / 3 - least >= BAND.top) target = Math.max(scroll, least);
      }
      target = fixed ? 0 : Math.max(0, target);
      if (target !== scroll) {
        const t0 = p.from - MOTION.scrollLead;
        state.scrollTrack.push({ t0, from: scrollAt(state, t0), to: target });
        scroll = target;
      }
      // A part taller than the view (a long listing, a tall picture) is moved through while it is
      // on show, a page at a time, so that its end is seen.
      const tall = p.height - (BAND.floor - BAND.top);
      if (tall > 40 && Number.isFinite(p.end)) {
        const pages = Math.ceil(tall / ((BAND.floor - BAND.top) * 0.7));
        for (let n = 1; n <= pages; n++) {
          const t0 = p.from + ((p.end - p.from) * n) / (pages + 1);
          const to = p.top - BAND.top + (tall * n) / pages;
          state.scrollTrack.push({ t0, from: scrollAt(state, t0), to });
          scroll = to;
        }
      }
      // The staff stands beside what is read at the column's edge. A centred equation or figure
      // is far from that edge, so beside those it closes to nothing.
      /** @type {[number, number]} */
      const to = p.els[0]?.matches('.b-math, .b-figure') ? [p.top + p.height / 2, 0] : [p.top + 6, Math.max(0, p.height - 12)];
      state.staffTrack.push({ t0: p.from, a: staff, b: to });
      staff = to;
    }

    if (el.classList.contains('comparison')) {
      // Each marker belongs to the whole item, even for a multi-sentence entry.
      for (const li of el.querySelectorAll('.li')) {
        const marker = li.querySelector('.marker');
        const first = state.parts.find(p => p.els.includes(marker));
        if (!first) continue;
        state.follow.push({ node: /** @type {HTMLElement} */ (li), part: first });
        const end = li.querySelector('.li-body .u:last-child')?.getAttribute('data-u');
        const last = state.parts.find(p => p.els.some(e => e.dataset.u === end));
        const trace = traceAnimation(li, { from: first.from, until: last?.until ?? first.until });
        if (trace) state.anims.push(trace);
      }
    }
    // What moves inside a part: equations, figures and diagrams. With the page ahead on show
    // they are already there, so nothing is built.
    if (!look.ahead) {
      for (const p of state.pin ? [state.pin.part, ...state.parts] : state.parts) {
        for (const node of p.els) {
          const anim = node.matches('.b-math') ? equationBuild(p, node) : node.matches('.b-drawn') ? diagramBuild(p, node) : node.matches('.b-figure:not(.missing)') ? figureDraw(p, node) : null;
          if (anim) state.anims.push(anim);
        }
      }
    }
    el.style.opacity = '0';
  }

  const rail = document.getElementById('rail');
  railWidths = rail ? [...rail.children].map((seg) => /** @type {HTMLElement} */ (seg).offsetWidth) : [];
  for (const state of scenes) state.el.style.display = 'none';
}

/**
 * Works out where a figure stands: as large as the stage allows while it is alone, then at the left
 * of the text that follows it. Both boxes keep the picture's own shape.
 */
function measurePin(/** @type {SceneState} */ state, /** @type {import('../src/types').FigureScene} */ scene) {
  const el = /** @type {HTMLElement} */ (state.el.querySelector('.pin'));
  const picture = /** @type {HTMLImageElement | null} */ (el.querySelector('img'));
  const drawn = /** @type {SVGSVGElement | null} */ (el.querySelector('.b-drawn svg'));
  const size = drawn ? [drawn.viewBox.baseVal.width, drawn.viewBox.baseVal.height] : picture ? [picture.naturalWidth, picture.naturalHeight] : [0, 0];
  const aspect = size[0] && size[1] ? size[0] / size[1] : 1.6;
  // A diagram is not made larger than its labels can bear; a picture fills the room it has.
  const inside = ([left, top, width, height], largest = Infinity) => {
    const w = Math.min(width, height * aspect, drawn && size[0] ? size[0] * largest : Infinity);
    const h = w / aspect;
    return [left + (width - w) / 2, top + (height - h) / 2, w, h];
  };
  const part = scene.items[0].parts[0];
  const next = scene.items[1]?.parts[0];
  const alone = drawn ? inside(DIAGRAM_BOX, DIAGRAM_LARGEST) : inside([200, 140, 1520, 840]);
  state.pin = {
    el,
    part: { from: part.start - MOTION.lead, until: Infinity, rest: Infinity, end: part.end, els: [...el.querySelectorAll('[data-u]')].map((e) => /** @type {HTMLElement} */ (e)), top: 0, height: 0, dim: 1, lastO: -1, lastL: -1 },
    from: alone,
    to: next ? inside(look.size > 1.1 ? [120, 150, 860, 800] : [120, 150, 920, 800]) : alone,
    moves: next ? next.start - MOTION.pinLead : Infinity,
  };
  // The figure is where it stands alone while what moves inside it is worked out.
  Object.assign(el.style, { left: alone[0] + 'px', top: alone[1] + 'px', width: alone[2] + 'px', height: alone[3] + 'px' });
}

// ───────────────────────────── What moves inside a part ─────────────────────────────

/** An anim over pieces that arrive one after another: `at[i]` is when piece i begins to. */
function arrivals(/** @type {HTMLElement[][]} */ pieces, /** @type {number[]} */ at) {
  for (const group of pieces) for (const node of group) node.classList.add('piece');
  const level = (t, i) => q(ease((t - at[i]) / MOTION.piece));
  let last = '';
  return {
    from: Math.min(...at),
    to: Math.max(...at) + MOTION.piece,
    key: (t) => at.map((_, i) => level(t, i)).join(','),
    draw: (t) => {
      const now = at.map((_, i) => level(t, i));
      if (now.join() === last) return;
      last = now.join();
      pieces.forEach((group, i) => group.forEach((node) => node.style.setProperty('--a', String(now[i]))));
    },
  };
}

/**
 * An equation on its own line arrives a piece at a time while it is read: KaTeX sets it as
 * terms side by side, or as rows when it is aligned, and each is given its turn by how much of
 * the equation comes before it.
 * @returns {Anim | null}
 */
function equationBuild(/** @type {PartState} */ p, /** @type {HTMLElement} */ el) {
  const html = el.querySelector('.katex-html');
  if (!html || !Number.isFinite(p.end)) return null;
  /** @type {HTMLElement[][]} */
  let pieces = /** @type {HTMLElement[]} */ ([...html.querySelectorAll(':scope > .base')]).map((base) => [base]);
  const tables = html.querySelectorAll('.mtable');
  if (pieces.length < 2 && tables.length === 1) {
    // Aligned lines: a row is the same child of every column.
    const columns = [...tables[0].querySelectorAll(':scope > [class^="col-align"] > .vlist-t > .vlist-r:first-child > .vlist')].map((c) => /** @type {HTMLElement[]} */ ([...c.children]));
    const rows = Math.max(0, ...columns.map((c) => c.length));
    pieces = Array.from({ length: rows }, (_, r) => columns.map((c) => c[r]).filter(Boolean));
  }
  const length = Math.min(p.end - p.from, 8);
  if (pieces.length < 2 || length < 1.4) return null;
  // A piece's share of the time is its width: about how long it takes to say.
  const widths = pieces.map((group) => Math.max(1, ...group.map((node) => node.getBoundingClientRect().width)));
  const whole = widths.reduce((a, b) => a + b, 0);
  let before = 0;
  const at = widths.map((w) => {
    const t = p.from + length * 0.84 * (before / whole);
    before += w;
    return t;
  });
  const anim = arrivals(pieces, at);
  if (look.composition === 'scenes') el.classList.add('tracing');
  return anim;
}

/**
 * A figure is uncovered from left to right as it arrives.
 * @returns {Anim | null}
 */
function figureDraw(/** @type {PartState} */ p, /** @type {HTMLElement} */ el) {
  if (!el.querySelector('img')) return null;
  const plot = el.classList.contains('plot');
  const length = plot ? Math.min(3, (p.end - p.from) * 0.73) : Math.min(MOTION.draw, Math.max(0.6, (p.end - p.from) * 0.4));
  const level = (t) => Math.round(easeInOut((t - p.from - MOTION.lead) / length) * 60) / 60;
  let last = -1;
  return {
    from: p.from,
    to: p.from + MOTION.lead + length,
    key: (t) => String(level(t)),
    draw: (t) => {
      const now = level(t);
      if (now === last) return;
      last = now;
      el.style.setProperty('--draw', String(now));
      el.classList.toggle('drawing', now < 1);
    },
  };
}

/**
 * A diagram is built while it is held: its boxes rank by rank along the way it reads, each line
 * just before the box it leads to.
 * @returns {Anim | null}
 */
function diagramBuild(/** @type {PartState} */ p, /** @type {HTMLElement} */ el) {
  const svg = el.querySelector('svg');
  const nodes = /** @type {SVGGElement[]} */ ([...(svg?.querySelectorAll('g.node') ?? [])]);
  if (!svg || nodes.length < 2 || !Number.isFinite(p.end)) return null;
  const boxes = nodes.map((n) => n.getBoundingClientRect());
  const across = el.dataset.direction === 'LR' || el.dataset.direction === 'RL';
  const along = (b) => (across ? b.left + b.width / 2 : b.top + b.height / 2);
  const beside = (b) => (across ? b.top : b.left);

  // Boxes whose middles are close along the reading direction are one rank.
  const order = nodes.map((_, i) => i).sort((a, b) => along(boxes[a]) - along(boxes[b]) || beside(boxes[a]) - beside(boxes[b]));
  const slack = Math.min(...boxes.map((b) => (across ? b.width : b.height))) / 2;
  /** @type {number[][]} */
  const ranks = [];
  for (const i of order) {
    const rank = ranks[ranks.length - 1];
    if (rank && along(boxes[i]) - along(boxes[rank[0]]) <= slack) rank.push(i);
    else ranks.push([i]);
  }
  const length = Math.min(p.end - p.from, 14);
  const step = ranks.length > 1 ? Math.max(0.25, Math.min(1, (length * 0.62 - 0.6) / (ranks.length - 1))) : 0;
  const when = new Array(nodes.length).fill(p.from);
  ranks.forEach((rank, r) => rank.sort((a, b) => beside(boxes[a]) - beside(boxes[b])).forEach((i, n) => (when[i] = p.from + 0.3 + r * step + n * 0.07)));

  /** @type {HTMLElement[][]} */
  const pieces = nodes.map((n) => [/** @type {any} */ (n)]);
  const at = [...when];
  // A line belongs to the box it ends at, and arrives just before it.
  const nearest = (x, y) => {
    let best = 0;
    let least = Infinity;
    boxes.forEach((b, i) => {
      const d = Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom));
      if (d < least) [least, best] = [d, i];
    });
    return best;
  };
  /** @type {{ x: number, y: number, at: number }[]} */
  const middles = [];
  for (const path of /** @type {SVGPathElement[]} */ ([...svg.querySelectorAll('path.flowchart-link')])) {
    const matrix = path.getScreenCTM();
    const total = path.getTotalLength();
    if (!matrix || !total) continue;
    const [start, middle, end] = [0, total / 2, total].map((d) => path.getPointAtLength(d).matrixTransform(matrix));
    const t = Math.max(when[nearest(start.x, start.y)] + 0.1, when[nearest(end.x, end.y)] - 0.2);
    pieces.push([/** @type {any} */ (path)]);
    at.push(t);
    middles.push({ x: middle.x, y: middle.y, at: t });
  }
  // A word on a line arrives with the line; a group's outline, with the first box inside it.
  for (const label of /** @type {SVGGElement[]} */ ([...svg.querySelectorAll('g.edgeLabel')])) {
    const b = label.getBoundingClientRect();
    if (!b.width || !middles.length) continue;
    const [x, y] = [b.left + b.width / 2, b.top + b.height / 2];
    const line = middles.reduce((best, m) => (Math.hypot(m.x - x, m.y - y) < Math.hypot(best.x - x, best.y - y) ? m : best));
    pieces.push([/** @type {any} */ (label)]);
    at.push(line.at);
  }
  for (const cluster of /** @type {SVGGElement[]} */ ([...svg.querySelectorAll('g.cluster')])) {
    const b = cluster.getBoundingClientRect();
    const inside = boxes.map((n, i) => (n.left >= b.left - 1 && n.right <= b.right + 1 && n.top >= b.top - 1 && n.bottom <= b.bottom + 1 ? when[i] : Infinity));
    pieces.push([/** @type {any} */ (cluster)]);
    at.push(Math.min(p.from + 0.3 + ranks.length * step, ...inside) - 0.1);
  }
  return arrivals(pieces, at);
}

/** The figure's box at time t, in half pixels. */
function pinAt(/** @type {SceneState} */ state, t) {
  const pin = state.pin;
  if (!pin) return [];
  const k = easeInOut((t - pin.moves) / MOTION.pin);
  return pin.from.map((v, i) => Math.round((v + (pin.to[i] - v) * k) * 2) / 2);
}

function scrollAt(/** @type {SceneState} */ state, t) {
  const track = state.scrollTrack;
  let value = 0;
  for (let i = track.length - 1; i >= 0; i--) {
    if (track[i].t0 <= t) {
      const k = easeInOut((t - track[i].t0) / MOTION.scroll);
      value = track[i].from + (track[i].to - track[i].from) * k;
      break;
    }
  }
  return Math.round(value * 2) / 2;
}

function staffAt(/** @type {SceneState} */ state, t) {
  const track = state.staffTrack;
  for (let i = track.length - 1; i >= 0; i--) {
    if (track[i].t0 <= t) {
      const k = ease((t - track[i].t0) / MOTION.staff);
      const { a, b } = track[i];
      // The very first part grows the staff from nothing.
      const from = i === 0 ? [b[0], 0] : a;
      return [Math.round(from[0] + (b[0] - from[0]) * k), Math.round(from[1] + (b[1] - from[1]) * k)];
    }
  }
  return [0, 0];
}

function sceneIndexAt(t) {
  for (let i = scenes.length - 1; i >= 0; i--) if (scenes[i].scene.start <= t) return i;
  return 0;
}

function sceneOpacity(scene, t) {
  if (look.composition === 'scenes') {
    if (scene.kind !== 'title' || scene.start === 0) return 1;
    return q(ease((t - scene.start) / 0.22));
  }
  const fadeIn = ease((t - scene.start) / MOTION.sceneIn);
  const isLast = scene.end >= plan.duration;
  const fadeOut = isLast ? 1 : ease((scene.end - t) / MOTION.sceneOut);
  return q(Math.min(fadeIn, fadeOut));
}

/**
 * A part at time t: its opacity, how "lit" it is (1 while it is being spoken), and how far it
 * still has to rise into place. Text ahead of the voice is hidden, or shown faintly when the
 * owner has asked to see the page ahead; in that case nothing moves as it arrives.
 */
function partAt(/** @type {PartState} */ p, t) {
  const ahead = look.ahead;
  if (t < p.from) return [ahead, 0, ahead ? 0 : 1];
  if (t < p.until) {
    // The rise is worked out from the rounded level, so it never tells two frames apart on its own.
    const a = q(ease((t - p.from) / MOTION.partIn));
    return [q(ahead + (1 - ahead) * a), a, ahead ? 0 : q(1 - a)];
  }
  return [q(1 - (1 - p.dim) * ease((t - p.rest) / MOTION.partOut)), q(1 - ease((t - p.until) / MOTION.partOut)), 0];
}

/** Width in pixels of each chapter's filled rail, in steps of two pixels. */
function railAt(t) {
  let key = '';
  if (!look.rail) return key;
  for (let i = 0; i < plan.chapters.length; i++) {
    const start = plan.chapters[i].start;
    const end = plan.chapters[i + 1]?.start ?? plan.duration;
    const k = clamp01((t - start) / Math.max(end - start, 0.001));
    key += Math.floor((k * railWidths[i]) / 2) * 2 + ',';
  }
  return key;
}

/**
 * A string that is equal for two times exactly when their frames look the same.
 * @param {number} t
 */
function signatureAt(t) {
  const i = sceneIndexAt(t);
  const state = scenes[i];
  const { scene } = state;
  let sig = `${i}|${sceneOpacity(scene, t)}|${railAt(t)}|`;
  if (scene.kind === 'title') {
    const p = look.composition === 'scenes' ? t - scene.start : Math.min(t - scene.start, state.titleLength);
    return sig + Math.round(p * 60);
  }
  sig += `${scrollAt(state, t)}|${staffAt(state, t)}|`;
  if (state.pin) sig += `${pinAt(state, t)}|${partAt(state.pin.part, t)}|`;
  // Parts before the first unfinished one are fully dimmed; parts after the last started are hidden.
  let started = 0;
  for (const p of state.parts) {
    if (p.from > t) break;
    started++;
    if (t < p.rest + MOTION.partOut) sig += partAt(p, t) + ';';
  }
  // What moves inside a part counts only while it moves: before, the part is hidden; after, it is whole.
  for (const anim of state.anims) if (t >= anim.from && t <= anim.to) sig += '~' + anim.key(t);
  return sig + started;
}

/**
 * Draws the frame for time t and returns its signature.
 * @param {number} t
 */
function seek(t) {
  t = Math.max(0, Math.min(t, plan.duration));
  const i = sceneIndexAt(t);
  if (i !== active) {
    if (active >= 0) scenes[active].el.style.display = 'none';
    scenes[i].el.style.display = 'block';
    active = i;
  }
  const state = scenes[i];
  const { scene, el } = state;
  el.style.opacity = String(sceneOpacity(scene, t));

  railAt(t)
    .split(',')
    .forEach((px, k) => {
      if (railFills[k]) railFills[k].style.width = px + 'px';
    });

  if (scene.kind === 'title') {
    const p = t - scene.start;
    const art = /** @type {SVGElement | null} */ (el.querySelector('.engraving .lines'));
    if (art) art.setAttribute('transform', `rotate(${(p * 4).toFixed(3)}) scale(${1 + 0.055 * ease(p / 3)})`);
    const elapsed = look.composition === 'scenes' ? 0.65 + p * Math.max(1, state.titleLength / Math.max(0.1, (scene.end - scene.start) * 0.65)) : p;
    for (const r of state.reveals) r.el.style.setProperty(r.name, String(q(ease((elapsed - r.at) / r.length))));
    return signatureAt(t);
  }

  if (state.pin) {
    const [left, top, width, height] = pinAt(state, t);
    Object.assign(state.pin.el.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
    drawPart(state.pin.part, t);
  }
  /** @type {HTMLElement} */ (state.flow).style.transform = `translateY(${-scrollAt(state, t)}px)`;
  const [top, height] = staffAt(state, t);
  const staff = /** @type {HTMLElement} */ (state.staff);
  staff.style.top = top + 'px';
  staff.style.height = height + 'px';

  for (const p of state.parts) drawPart(p, t);
  for (const anim of state.anims) anim.draw(t);
  // Worked out from the same rounded level as the part itself, so the signature covers it.
  for (const { node, part } of state.follow) node.style.opacity = String(q(look.ahead + (1 - look.ahead) * q(ease((t - part.from) / MOTION.partIn))));
  return signatureAt(t);
}

function drawPart(/** @type {PartState} */ p, t) {
  const [o, lit, rise] = partAt(p, t);
  if (o === p.lastO && lit === p.lastL) return;
  p.lastO = o;
  p.lastL = lit;
  // Block-level parts move up a little as they arrive; once read, they stay put.
  for (const node of p.els) {
    node.style.setProperty('--o', String(o));
    node.style.setProperty('--lit', String(lit));
    node.style.setProperty('--rise', String(rise));
  }
}

/**
 * The first frame after `frame` that looks different, or `last` when nothing changes before it.
 * @param {number} frame
 * @param {number} last
 */
function nextChange(frame, last) {
  const fps = plan.stage.fps;
  const sig = signatureAt(frame / fps);
  for (let f = frame + 1; f < last; f++) if (signatureAt(f / fps) !== sig) return f;
  return last;
}

/** A flowchart's first line, which says which way it reads. */
const DIRECTION = /^(\s*(?:flowchart|graph)\s+)(TD|TB|BT|LR|RL)\b/m;
const TURNED = { TD: 'LR', TB: 'LR', BT: 'LR', LR: 'TD', RL: 'TD' };
const SUPERSCRIPT = /([A-Za-z0-9)\]])\^(?:\(([^()]{1,24})\)|\{([^{}]{1,24})\}|(-?[A-Za-z0-9]{1,4}))/g;
const SUBSCRIPT = /(^|[^A-Za-z0-9_])([A-Za-z])_(?:\{([^{}]{1,12})\}|([A-Za-z0-9]{1,3}))(?![A-Za-z0-9_])/g;

/** Each diagram as it was drawn, for a page that is to do without the library. @type {Map<string, string>} */
const drawings = new Map();

/**
 * Draws mermaid blocks as diagrams, before anything is measured. A block the library cannot
 * read stays on the stage as its source text.
 *
 * A flowchart is laid out more than once, the way it was written and turned a quarter, with wide
 * boxes and with narrow ones, and the layout whose words come out largest in the room it has is
 * kept. The way it was written wins unless another is clearly better.
 */
async function drawDiagrams() {
  const blocks = /** @type {HTMLElement[]} */ ([...stage.querySelectorAll('.b-diagram')]);
  if (!blocks.length) return;
  const face = getComputedStyle(stage).getPropertyValue('--label').trim() || 'sans-serif';
  try {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '../vendor/mermaid/mermaid.min.js';
      script.onload = resolve;
      script.onerror = () => reject(new Error('The diagram library did not load.'));
      document.head.appendChild(script);
    });
    await document.fonts.load(`500 22px ${face.split(',')[0]}`);
  } catch (err) {
    console.error(err);
    return;
  }
  const mermaid = /** @type {any} */ (window).mermaid;
  // The colours here only have to be ones the library can read: player.css and the theme set the real ones.
  const setUp = (wrappingWidth) =>
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      deterministicIds: true,
      theme: 'base',
      themeVariables: {
        darkMode: true, background: '#000000', primaryColor: '#000000', secondaryColor: '#000000', tertiaryColor: '#000000',
        primaryTextColor: '#f3efe7', primaryBorderColor: '#a9a59c', lineColor: '#6f6c66', fontFamily: face, fontSize: '22px',
      },
      flowchart: { useMaxWidth: false, curve: 'basis', padding: 16, nodeSpacing: 34, rankSpacing: 44, wrappingWidth },
    });
  let drawn = 0;
  for (const block of blocks) {
    const source = block.textContent ?? '';
    // Alone on the stage a diagram has most of it; in the column, the column's width.
    const room = block.closest('.pin') ? [DIAGRAM_BOX[2], DIAGRAM_BOX[3]] : [/** @type {HTMLElement} */ (block.parentElement).clientWidth, 580];
    const written = DIRECTION.exec(source)?.[2];
    const tries = written ? [[written, 420], [written, 280], [TURNED[written], 420], [TURNED[written], 280]] : [[null, 420]];
    /** @type {{ svg: string, scale: number, direction: string | null } | null} */
    let best = null;
    for (const [direction, wrap] of tries) {
      const id = `diagram-${drawn++}`;
      try {
        setUp(wrap);
        const { svg } = await mermaid.render(id, direction ? source.replace(DIRECTION, `$1${direction}`) : source);
        const size = /viewBox="[\d.-]+ [\d.-]+ ([\d.]+) ([\d.]+)"/.exec(svg);
        const scale = size ? Math.min(room[0] / Number(size[1]), room[1] / Number(size[2]), DIAGRAM_LARGEST) : 0;
        if (!best || scale > best.scale * (direction === written ? 1.03 : 1.15)) best = { svg, scale, direction };
      } catch (err) {
        console.error('A diagram could not be drawn:', /** @type {Error} */ (err).message);
        document.getElementById(`d${id}`)?.remove();
      }
    }
    if (!best) continue;
    const figure = document.createElement('figure');
    figure.className = 'b b-figure b-drawn u';
    figure.dataset.u = block.dataset.u;
    figure.dataset.direction = best.direction ?? '';
    figure.innerHTML = best.svg;
    houseStyle(figure);
    block.replaceWith(figure);
    drawings.set(block.dataset.u ?? '', figure.outerHTML);
  }
}

/** What the stage changes in a drawn diagram that a stylesheet cannot. */
function houseStyle(/** @type {HTMLElement} */ figure) {
  // Arrowheads large enough to be seen from where the video is watched.
  for (const marker of figure.querySelectorAll('marker')) {
    for (const name of ['markerWidth', 'markerHeight']) {
      const size = parseFloat(marker.getAttribute(name) ?? '');
      if (size) marker.setAttribute(name, String(size * 1.5));
    }
  }
  // In a label, e^(rt) and y_c are written as they would be on a board.
  const walker = document.createTreeWalker(figure, NodeFilter.SHOW_TEXT);
  /** @type {Text[]} */
  const texts = [];
  while (walker.nextNode()) texts.push(/** @type {Text} */ (walker.currentNode));
  for (const node of texts) {
    const text = node.nodeValue ?? '';
    if (!/[\^_]/.test(text) || !node.parentElement?.closest('.nodeLabel, .edgeLabel')) continue;
    const safe = text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] ?? c);
    const set = safe.replace(SUPERSCRIPT, '$1<sup>$2$3$4</sup>').replace(SUBSCRIPT, '$1$2<sub>$3$4</sub>');
    if (set === safe) continue;
    // Put in as it is, with nothing wrapped round it: the library's own stylesheet gives every
    // span in a diagram its placeholder colour, which is light, and on a light ground is unseen.
    const holder = document.createElement('template');
    holder.innerHTML = set;
    node.replaceWith(holder.content);
  }
}

/**
 * Loads the theme the plan names, after the stage's own styles and before the user's. A theme
 * that cannot be loaded leaves the stage in its own look.
 */
function loadTheme() {
  if (!look.theme) return Promise.resolve();
  return new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `../themes/${encodeURIComponent(look.theme)}/theme.css`;
    link.onload = link.onerror = () => resolve(undefined);
    const own = document.getElementById('own-styles');
    if (own) own.before(link);
    else document.head.appendChild(link);
  });
}

async function start() {
  const params = new URLSearchParams(location.search || location.hash.slice(1));
  // A film saved as one page has its plan, its styles and its fonts in it.
  const inside = document.getElementById('plan')?.textContent;
  if (inside) plan = JSON.parse(inside);
  else {
    const url = params.get('plan');
    if (!url) throw new Error('No plan given. Open the player as ?plan=<url of plan.json>.');
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not load the plan (${res.status}).`);
    plan = await res.json();
  }
  if (plan.look) look = { ...look, ...plan.look };
  if (params.has('canvas')) sheet = easel(Number(params.get('canvas')) || 1);
  if (!inside) await loadTheme();

  build();
  await new Promise((r) => requestAnimationFrame(() => r(undefined)));
  await document.fonts.ready;
  await drawDiagrams();
  await Promise.all([...document.images].map((img) => img.decode().catch(() => {})));
  if (look.composition === 'scenes') {
    for (const el of stage.querySelectorAll('.column')) compose(el);
    if (!look.ahead) await Promise.all([...document.images].map(preparePlot));
  }
  await document.fonts.ready;
  fit();
  measure();
  seek(0);
  return { duration: plan.duration, fps: plan.stage.fps, title: plan.title, chapters: plan.chapters, mode: plan.mode, audio: plan.audio };
}

/**
 * The stage inside a canvas, for a browser that can draw a live page into one (Chrome 157 and
 * later). The page then takes its own pictures, and a video can be made with no screenshots.
 * @type {{ canvas: HTMLCanvasElement, paint: () => Promise<void> } | null}
 */
let sheet = null;

function easel(/** @type {number} */ scale) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: false });
  if (!context || !('drawElementImage' in context)) return null;
  canvas.width = Math.round(plan.stage.width * scale);
  canvas.height = Math.round(plan.stage.height * scale);
  canvas.style.cssText = `display:block;width:${plan.stage.width}px;height:${plan.stage.height}px`;
  canvas.setAttribute('content', 'drawable');
  canvas.setAttribute('layoutsubtree', '');
  stage.setAttribute('drawable', '');
  stage.before(canvas);
  canvas.append(stage);
  /** @type {(() => void) | null} */
  let waiting = null;
  canvas.addEventListener('paint', () => {
    /** @type {any} */ (context).drawElementImage(stage, 0, 0, canvas.width, canvas.height);
    waiting?.();
    waiting = null;
  });
  return { canvas, paint: () => new Promise((resolve) => ((waiting = () => resolve(undefined)), /** @type {any} */ (canvas).requestPaint())) };
}

const ready = start();
ready.catch((err) => {
  stage.innerHTML = `<pre style="margin:120px;font:28px monospace;color:var(--ink);white-space:pre-wrap">${String(err.message).replace(/</g, '&lt;')}</pre>`;
});

/** @type {any} */ (window).rhapsode = { ready, seek, signatureAt, nextChange, sheet: () => sheet, pack: () => pack(plan, drawings) };

// @ts-check
/** The film's picture: the player in a frame of 1920 by 1080, drawn at the size there is room for. */

/** @typedef {import('../src/types').Plan} Plan */

const WIDTH = 1920;
const HEIGHT = 1080;

/** A chapter's colour, as the stage draws it. */
export const colourOf = (/** @type {import('../src/types').Look} */ look, /** @type {number} */ hue) => `oklch(${look.light} ${look.chroma} ${(look.from + look.span * hue) % 360})`;

/** The player, given a plan. `canvas` has it draw itself into one. */
export async function playerFor(/** @type {Plan} */ plan, /** @type {string} */ home, /** @type {Element} */ parent, canvas = false) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(plan)], { type: 'application/json' }));
  const el = document.createElement('iframe');
  el.title = plan.title;
  el.tabIndex = -1;
  el.src = `${home}player/stage.html#plan=${encodeURIComponent(url)}${canvas ? '&canvas=1' : ''}`;
  el.className = 'next';
  parent.append(el);
  await new Promise((r) => el.addEventListener('load', r, { once: true }));
  const player = /** @type {any} */ (el.contentWindow).rhapsode;
  await player.ready;
  URL.revokeObjectURL(url);
  return { el, player };
}

export class Stage {
  constructor(/** @type {HTMLElement} */ parent, /** @type {string} */ home) {
    this.parent = parent;
    this.home = home;
    /** @type {Awaited<ReturnType<typeof playerFor>> | null} */
    this.now = null;
    this.turn = 0;
    this.last = -1;
    new ResizeObserver(() => fit(parent)).observe(parent);
  }

  /** Lays the plan out behind the picture on show, and changes over once it is ready. */
  async show(/** @type {Plan} */ plan, /** @type {() => number} */ time) {
    const turn = ++this.turn;
    const next = await playerFor(plan, this.home, this.parent);
    if (turn !== this.turn) return next.el.remove();
    next.player.seek(time());
    this.now?.el.remove();
    next.el.className = '';
    this.now = next;
    this.last = -1;
  }

  seek(/** @type {number} */ t) {
    if (t === this.last) return;
    this.last = t;
    this.now?.player.seek(t);
  }
}

export function fit(/** @type {HTMLElement} */ parent) {
  const scale = Math.min(parent.clientWidth / WIDTH, parent.clientHeight / HEIGHT);
  parent.style.setProperty('--scale', String(scale));
  parent.style.setProperty('--left', `${(parent.clientWidth - WIDTH * scale) / 2}px`);
  parent.style.setProperty('--top', `${(parent.clientHeight - HEIGHT * scale) / 2}px`);
}

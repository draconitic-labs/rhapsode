// @ts-check
/** The controls of a film saved as one web page. The voice's own clock is the film's. */
import './player.js';

const player = /** @type {any} */ (window).rhapsode;
const $ = (/** @type {string} */ s) => /** @type {any} */ (document.querySelector(s));
const read = (/** @type {string} */ id) => JSON.parse($(id).textContent);
/** @type {import('../src/types').Plan} */
const plan = read('#plan');
/** @type {[from: number, to: number, words: string][]} */
const captions = read('#captions');

const root = document.documentElement;
const main = $('main'), stage = $('#stage'), voice = /** @type {HTMLAudioElement} */ ($('audio'));
const line = $('.line'), clock = $('.clock'), caption = $('.caption');
const spoken = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('.words [data-t]')]);
const time = (/** @type {number} */ s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const chapterAt = (/** @type {number} */ t) => plan.chapters.findLast((c) => c.start <= t + 0.01) ?? plan.chapters[0];

function draw() {
  const t = Math.min(voice.currentTime, plan.duration);
  player.seek(t);
  clock.textContent = `${time(t)} / ${time(plan.duration)}`;
  line.setAttribute('aria-valuenow', String(Math.round(t)));
  line.setAttribute('aria-valuetext', `${time(t)}, ${chapterAt(t)?.title ?? ''}`);
  for (const el of line.children) {
    const a = Number(el.dataset.start), b = Number(el.dataset.end);
    el.style.setProperty('--played', String(Math.max(0, Math.min(1, (t - a) / (b - a)))));
  }
  if (!caption.hidden) caption.textContent = captions.find((c) => c[0] <= t + 0.05 && t < c[1])?.[2] ?? '';
  const now = root.classList.contains('started') ? spoken.findLast((el) => Number(el.dataset.t) <= t + 0.05) : null;
  if (now?.classList.contains('now')) return;
  for (const el of spoken) el.classList.toggle('now', el === now);
}

function frame() {
  draw();
  if (!voice.paused) requestAnimationFrame(frame);
}

function toggle() {
  root.classList.add('started');
  voice.paused ? voice.play() : voice.pause();
}

function go(/** @type {number} */ t) {
  root.classList.add('started');
  voice.currentTime = Math.max(0, Math.min(t, plan.duration - 0.05));
  draw();
}

function controls() {
  const { style } = stage;
  for (const name of ['--from', '--span', '--chroma', '--light']) main.style.setProperty(name, style.getPropertyValue(name));
  line.append(
    ...plan.chapters.map((c, i) => {
      const start = i ? c.start : 0;
      const end = plan.chapters[i + 1]?.start ?? plan.duration;
      const el = document.createElement('span');
      Object.assign(el.dataset, { start, end });
      el.title = c.title;
      el.style.flexGrow = String(end - start);
      el.style.setProperty('--h', String(c.hue));
      return el;
    }),
  );
  line.setAttribute('aria-valuemax', String(Math.round(plan.duration)));

  const at = (/** @type {PointerEvent} */ e) => {
    const box = line.getBoundingClientRect();
    go(((e.clientX - box.left) / box.width) * plan.duration);
  };
  line.addEventListener('pointerdown', (/** @type {PointerEvent} */ e) => {
    line.setPointerCapture(e.pointerId);
    at(e);
  });
  line.addEventListener('pointermove', (/** @type {PointerEvent} */ e) => line.hasPointerCapture(e.pointerId) && at(e));

  $('.picture').onclick = toggle;
  $('.play').onclick = toggle;
  $('.speed').onchange = () => (voice.playbackRate = Number($('.speed').value));
  $('.captions').onclick = () => {
    caption.hidden = !caption.hidden;
    $('.captions').setAttribute('aria-pressed', String(!caption.hidden));
    draw();
  };
  // A phone lets only its own video player fill the screen.
  $('.full').hidden = !document.fullscreenEnabled;
  $('.full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : main.requestFullscreen());
  $('.words').onclick = (/** @type {MouseEvent} */ e) => {
    const el = /** @type {HTMLElement} */ (e.target).closest('[data-t]');
    if (el && getSelection()?.isCollapsed) go(Number(/** @type {HTMLElement} */ (el).dataset.t));
  };
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || /** @type {HTMLElement} */ (e.target).matches('select')) return;
    const step = { ArrowLeft: -5, ArrowRight: 5 }[e.key];
    if (step) go(voice.currentTime + step);
    else if (e.key === ' ' && !(/** @type {HTMLElement} */ (e.target).matches('button'))) toggle();
    else return;
    e.preventDefault();
  });

  for (const what of ['play', 'pause', 'ended']) {
    voice.addEventListener(what, () => {
      root.classList.toggle('playing', !voice.paused);
      $('.play').setAttribute('aria-label', voice.paused ? 'Play' : 'Pause');
      frame();
    });
  }
  voice.addEventListener('seeked', draw);
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: plan.title });
}

root.classList.add('js');
// Laid out at its own size first. Only then is it drawn at the size there is room for.
player.ready.then(() => {
  controls();
  const room = $('.room');
  const size = () => (stage.style.transform = `scale(${room.clientWidth / plan.stage.width})`);
  new ResizeObserver(size).observe(room);
  size();
  root.classList.add('live');
  draw();
}, () => root.classList.remove('js'));

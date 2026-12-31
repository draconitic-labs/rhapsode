// @ts-check
/**
 * A film as one web page: the player, its fonts, its pictures and the voice in a single file.
 * It opens from a disk, from any web server and inside a frame, and asks the network for nothing.
 * Where scripts do not run, as in a phone's preview of an attachment, the voice and the words are
 * still there.
 */
import { captions } from './captions.js';

const text = (/** @type {string} */ s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
/** JSON that can stand inside a script element. */
const json = (/** @type {unknown} */ value) => JSON.stringify(value).replace(/</g, '\\u003c');

const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="go" d="M7 4.5v15l12.5-7.5z"/><path class="hold" d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z"/></svg>';
const FULL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5v2H6v3zM15 4h5v5h-2V6h-3zM4 15h2v3h3v2H4zM18 15h2v5h-5v-2h3z"/></svg>';

/**
 * @param {Object} film
 * @param {{ plan: import('../types').Plan, styles: string }} film.pack  What the player's pack() gave.
 * @param {import('../types').Script} film.script
 * @param {import('../types').Timeline} film.timeline
 * @param {string} film.sound   The voice, as a data: address.
 * @param {string} film.player  player/page.js with what it imports, as one script.
 * @param {string} film.look    player/page.css
 */
export function filmPage({ pack, script, timeline, sound, player, look }) {
  const { plan, styles } = pack;
  const cue = new Map(timeline.cues.map((c) => [c.utteranceId, c]));
  // Code is shown, not said: its lines come from the plan, without their colors.
  const code = new Map(plan.scenes.flatMap((s) => s.items ?? []).filter((i) => i.kind === 'code')
    .map((i) => [i.id, i.html.replace(/^[^]*?<code>|<\/code>[^]*$/g, '').replace(/<[^>]+>/g, '')]));
  const said = script.utterances.filter((u) => u.kind === 'speech' ? u.display : code.has(u.blockId) || u.display.startsWith('Figure: '))
    .map((u) => ({ t: cue.get(u.id)?.start ?? 0, block: u.blockId, words: u.display }));
  /** The words under the film: a heading for each chapter, a paragraph for each block of the file. */
  const words = plan.chapters.map((c, i) => {
    const end = plan.chapters[i + 1]?.start ?? Infinity;
    const mine = said.filter((s) => s.t >= (i ? c.start : 0) - 0.01 && s.t < end - 0.01);
    /** @type {string[]} */
    const paragraphs = [];
    mine.forEach((s, k) => {
      const lines = code.get(s.block);
      const span = lines ? `<code data-t="${s.t}">${lines}</code>` : `<span data-t="${s.t}">${text(s.words)}</span>`;
      if (k && mine[k - 1].block === s.block) paragraphs[paragraphs.length - 1] += ` ${span}`;
      else paragraphs.push(span);
    });
    // A chapter's own title is the first thing said in it.
    if (mine[0] && mine[0].words.replace(/\W+/g, '').toLowerCase() === c.title.replace(/\W+/g, '').toLowerCase()) paragraphs.shift();
    const h = i ? 'h2' : 'h1';
    return `<${h} data-t="${i ? c.start : 0}">${text(c.title)}</${h}>\n${paragraphs.map((p) => `<p>${p}</p>`).join('\n')}`;
  });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${text(plan.title)}</title>
<style>
${styles.replace(/<\//g, '<\\/')}
${look}
</style>
</head>
<body>
<main>
<div class="picture"><div class="room"><div id="stage" aria-hidden="true"></div></div><button type="button" class="start" aria-label="Play">${PLAY}</button></div>
<p class="caption" hidden></p>
<div class="controls">
<button type="button" class="play" aria-label="Play">${PLAY}</button>
<div class="line" role="slider" tabindex="0" aria-label="Place in the film" aria-valuemin="0"></div>
<output class="clock"></output>
<select class="speed" aria-label="Speed"><option value="0.75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select>
<button type="button" class="captions" aria-pressed="false">Captions</button>
<button type="button" class="full" aria-label="Full screen">${FULL}</button>
</div>
<audio controls preload="auto" src="${sound}"></audio>
<article class="words">
${words.join('\n')}
</article>
</main>
<script type="application/json" id="plan">${json(plan)}</script>
<script type="application/json" id="captions">${json(captions(script, timeline))}</script>
<script>${player}</script>
</body>
</html>
`;
}

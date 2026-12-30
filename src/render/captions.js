// @ts-check
/** Captions, chapter lists and container metadata, all derived from the script and its timeline. */

/** @typedef {import('../types').Script} Script */
/** @typedef {import('../types').Timeline} Timeline */
/** @typedef {import('../types').Plan} Plan */

/** Target for the longest caption shown at once, in characters: two lines of about 40. */
const MAX_CAPTION = 80;

function clock(seconds, separator) {
  const ms = Math.round(seconds * 1000);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}${separator}${pad(ms % 1000, 3)}`;
}

/** Splits a sentence into captions of roughly equal length, breaking after punctuation when it is near. */
function pieces(text) {
  const words = text.split(/\s+/).filter(Boolean);
  const total = words.join(' ').length;
  const count = Math.ceil(total / MAX_CAPTION);
  if (count <= 1) return [words.join(' ')];
  const target = total / count;
  /** @type {string[]} */
  const out = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    const full = next.length > target + 8;
    const goodBreak = line.length >= target - 14 && /[,;:]$/.test(line);
    if (line && out.length < count - 1 && (full || goodBreak)) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  return out;
}

/**
 * What is said, when it is said, in pieces short enough to read at a glance.
 * @param {Script} script
 * @param {Timeline} timeline
 * @returns {[from: number, to: number, words: string][]}
 */
export function captions(script, timeline) {
  const cue = new Map(timeline.cues.map((c) => [c.utteranceId, c]));
  /** @type {[number, number, string][]} */
  const out = [];
  for (const u of script.utterances) {
    const c = cue.get(u.id);
    if (u.kind !== 'speech' || !c || !u.display) continue;
    const parts = pieces(u.display);
    const total = parts.reduce((sum, p) => sum + p.length, 0);
    let t = c.start;
    for (const part of parts) {
      const end = t + ((c.end - c.start) * part.length) / total;
      out.push([t, end, part]);
      t = end;
    }
  }
  return out;
}

/** The same as a SubRip file. */
export function srt(/** @type {Script} */ script, /** @type {Timeline} */ timeline) {
  return captions(script, timeline).map(([from, to, words], n) => `${n + 1}\n${clock(from, ',')} --> ${clock(to, ',')}\n${words}\n\n`).join('');
}

/** "0:00 Title" lines, the form a YouTube description reads as chapters. */
export function chapterList(/** @type {Plan} */ plan) {
  const long = plan.duration >= 3600;
  return (
    plan.chapters
      .map((c) => {
        const s = Math.floor(c.start);
        const mm = long ? String(Math.floor(s / 60) % 60).padStart(2, '0') : String(Math.floor(s / 60));
        const stamp = `${long ? Math.floor(s / 3600) + ':' : ''}${mm}:${String(s % 60).padStart(2, '0')}`;
        return `${stamp} ${c.title}`;
      })
      .join('\n') + '\n'
  );
}

/** ffmpeg metadata file carrying the title and chapters into the container. */
export function ffmetadata(/** @type {Plan} */ plan) {
  const escape = (s) => s.replace(/[=;#\\\n]/g, (c) => (c === '\n' ? ' ' : '\\' + c));
  const lines = [';FFMETADATA1', `title=${escape(plan.title)}`];
  plan.chapters.forEach((c, i) => {
    const end = plan.chapters[i + 1]?.start ?? plan.duration;
    lines.push('[CHAPTER]', 'TIMEBASE=1/1000', `START=${Math.round(c.start * 1000)}`, `END=${Math.round(end * 1000)}`, `title=${escape(c.title)}`);
  });
  return lines.join('\n') + '\n';
}

/** The narration as plain text, one utterance a line. */
export function transcript(/** @type {Script} */ script) {
  return script.utterances.filter((u) => u.kind === 'speech').map((u) => u.display).join('\n') + '\n';
}

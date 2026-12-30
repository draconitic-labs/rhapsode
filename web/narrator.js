// @ts-check
/**
 * Playing a film while its voice is still being made.
 *
 * The stage is laid out once, on the estimated timeline, and everything outside this file speaks
 * in that film time. Sentences are played at the length they really have, and the time inside each
 * is stretched to fit its estimate, so nothing on the stage has to be laid out again as they arrive.
 */

export const RATE = 24000;

/** One voice for the whole page. */
export class Voice extends EventTarget {
  constructor(/** @type {string} */ base) {
    super();
    this.base = base;
    /** @type {Worker | null} */
    this.worker = null;
    this.state = 'idle';
    this.fetched = [0, 1];
    /** @type {Map<string, { yes: (s: Float32Array) => void, no: (e: Error) => void }>} */
    this.asked = new Map();
    this.jobs = 0;
    /** Seconds of speech made in a second, as last seen. */
    this.pace = 0;
  }

  load() {
    if (this.worker) return;
    this.state = 'fetching';
    this.worker = new Worker(new URL('voice.worker.js', this.base), { type: 'module' });
    this.worker.onmessage = ({ data }) => {
      if (data.type === 'fetching') this.fetched = [data.done, data.total];
      if (data.type === 'opening') this.state = 'opening';
      if (data.type === 'ready') this.state = 'ready';
      if (data.type === 'said') {
        this.asked.get(data.job)?.yes(data.samples);
        this.asked.delete(data.job);
      }
      if (data.type === 'failed') {
        if (data.of === 'load') this.fail(data.message);
        this.asked.get(data.job)?.no(new Error(data.message));
        this.asked.delete(data.job);
      }
      this.dispatchEvent(new Event('change'));
    };
    this.worker.onerror = (e) => this.fail(e.message || 'The voice could not be started.');
    this.worker.postMessage({ type: 'load', base: this.base });
  }

  fail(/** @type {string} */ message) {
    this.state = 'failed';
    this.problem = message;
    this.worker?.terminate();
    this.worker = null;
    for (const a of this.asked.values()) a.no(new Error(message));
    this.asked.clear();
    this.dispatchEvent(new Event('change'));
  }

  /** Resolves when the voice can speak. */
  async ready() {
    this.load();
    while (this.state !== 'ready') {
      await new Promise((r) => this.addEventListener('change', r, { once: true }));
      if (this.state === 'failed') throw new Error(this.problem);
    }
  }

  /** @returns {Promise<Float32Array>} */
  say(/** @type {string} */ text, /** @type {string} */ voice, speed = 1) {
    this.load();
    const job = String(++this.jobs);
    return new Promise((yes, no) => {
      this.asked.set(job, { yes, no });
      this.worker?.postMessage({ type: 'say', job, text, voice, speed });
    });
  }
}

/**
 * @typedef {Object} Part  One utterance as it is played.
 * @property {string} id
 * @property {string | null} text  What the voice is sent; null for a silence.
 * @property {number} start  In film time.
 * @property {number} end
 * @property {number} next   Where the one after it starts.
 * @property {number} length Real seconds: the measured length once spoken, the estimate before.
 * @property {number} pause
 * @property {Sound | null} sound
 */

/** @typedef {{ buffer: AudioBuffer, at: number, length: number }} Sound  A sentence inside a recording. */

/** What a sentence is kept under: the same words in the same voice are never spoken twice. */
export const soundKey = (/** @type {string} */ voiceId, /** @type {number} */ speed, /** @type {string} */ text) => `${voiceId}|${speed}|${text}`;

export class Narrator extends EventTarget {
  /**
   * @param {{ script: import('../src/types').Script, timeline: import('../src/types').Timeline, voice: Voice,
   *           voiceId: string, speed: number, sounds: Map<string, Sound>, context: AudioContext | null }} opts
   */
  constructor(opts) {
    super();
    this.voice = opts.voice;
    this.voiceId = opts.voiceId;
    this.speed = opts.speed;
    this.sounds = opts.sounds;
    /** Whether the film is being watched with no voice at all. */
    this.silent = false;
    this.problem = '';
    this.duration = opts.timeline.duration;
    const { cues } = opts.timeline;
    /** @type {Part[]} */
    this.parts = opts.script.utterances.map((u, i) => ({
      id: u.id,
      text: u.kind === 'speech' ? u.spoken : null,
      start: cues[i].start,
      end: cues[i].end,
      next: cues[i + 1]?.start ?? this.duration,
      length: cues[i].end - cues[i].start,
      pause: (cues[i + 1]?.start ?? this.duration) - cues[i].end,
      sound: null,
    }));
    this.recall();
    this.context = opts.context;
    this.playing = false;
    this.waiting = false;
    this.head = { k: 0, off: 0 };
    /** @type {{ k: number, t0: number, node: AudioBufferSourceNode | null }[]} */
    this.ahead = [];
    this.making = false;
    this.closed = false;
    this.timer = 0;
  }

  get done() {
    return this.parts.filter((p) => p.text !== null && p.sound).length;
  }

  get total() {
    return this.parts.filter((p) => p.text !== null).length;
  }

  /** Takes up every sentence that has been spoken before. */
  recall() {
    for (const p of this.parts) {
      if (p.text === null || p.sound) continue;
      const sound = this.sounds.get(soundKey(this.voiceId, this.speed, p.text));
      if (sound) Object.assign(p, { sound, length: sound.length });
    }
    this.pump();
  }

  /** Speaks what has not been spoken, from the playhead on and then what lies behind it. */
  async make() {
    if (this.making) return;
    this.making = true;
    this.problem = '';
    try {
      while (!this.closed) {
        const from = this.position().k;
        const missing = (/** @type {Part} */ p) => p.text !== null && !p.sound;
        const part = this.parts.slice(from).find(missing) ?? this.parts.find(missing);
        if (!part) break;
        const { voiceId, speed } = this;
        await this.voice.ready();
        const began = performance.now();
        const samples = await this.voice.say(/** @type {string} */ (part.text), voiceId, speed);
        const buffer = new AudioBuffer({ length: Math.max(1, samples.length), numberOfChannels: 1, sampleRate: RATE });
        buffer.copyToChannel(/** @type {any} */ (samples), 0);
        this.voice.pace = buffer.duration / Math.max(0.001, (performance.now() - began) / 1000);
        this.sounds.set(soundKey(voiceId, speed, /** @type {string} */ (part.text)), { buffer, at: 0, length: buffer.duration });
        if (this.closed) return;
        this.recall();
        this.dispatchEvent(new Event('change'));
      }
    } catch (err) {
      this.problem = /** @type {Error} */ (err).message;
      if (this.waiting) this.pause();
      this.dispatchEvent(new Event('change'));
    } finally {
      this.making = false;
    }
  }

  play(/** @type {AudioContext | null} */ context = this.context) {
    if (this.playing || !context) return;
    this.context = context;
    context.resume();
    if (this.time() >= this.duration - 0.05) this.head = { k: 0, off: 0 };
    this.playing = true;
    this.ahead = [];
    if (!this.silent) this.make();
    this.pump();
    // Not animation frames: the sound must go on in a tab that is not being looked at.
    this.timer = window.setInterval(() => this.pump(), 200);
    this.dispatchEvent(new Event('change'));
  }

  pause() {
    if (!this.playing) return;
    this.head = this.position();
    this.playing = this.waiting = false;
    clearInterval(this.timer);
    for (const a of this.ahead) a.node?.stop();
    this.ahead = [];
    this.context?.suspend();
    this.dispatchEvent(new Event('change'));
  }

  /** Puts the next sentences on the sound card's clock, as far as they have been made. */
  pump() {
    if (!this.playing || !this.context) return;
    const now = this.context.currentTime;
    while (this.ahead.length > 1 && this.ahead[1].t0 <= now) this.ahead.shift();
    for (;;) {
      const last = this.ahead.at(-1);
      const k = last ? last.k + 1 : this.head.k;
      const off = last ? 0 : this.head.off;
      const free = last ? last.t0 + this.parts[last.k].length + this.parts[last.k].pause : now + 0.06;
      if (last && free > now + 6) break;
      if (k >= this.parts.length) {
        if (now >= free) {
          this.pause();
          this.head = { k: this.parts.length - 1, off: Infinity };
          this.dispatchEvent(new Event('end'));
        }
        break;
      }
      const part = this.parts[k];
      if (part.text !== null && !part.sound && !this.silent) {
        if (!last || now >= free - 0.02) this.waiting = true;
        break;
      }
      // Having run dry, it starts again with enough in hand not to stop at the next full stop.
      if (this.waiting && !this.enough(k)) break;
      const t0 = Math.max(free, now + 0.02) - off;
      let node = null;
      if (part.sound && off < part.length && !this.silent) {
        node = this.context.createBufferSource();
        node.buffer = part.sound.buffer;
        node.connect(this.context.destination);
        node.start(t0 + off, part.sound.at + off, part.length - off);
      }
      this.ahead.push({ k, t0, node });
      this.waiting = false;
    }
  }

  /** Whether enough has been spoken from part k on: what the voice would fall behind by, up to a quarter of a minute. */
  enough(/** @type {number} */ k) {
    const rest = this.parts.slice(k);
    const missing = rest.findIndex((p) => p.text !== null && !p.sound);
    if (missing < 0) return true;
    const long = (/** @type {Part[]} */ parts) => parts.reduce((sum, p) => sum + p.length + p.pause, 0);
    const behind = long(rest.slice(missing)) * Math.max(0, 1 / (this.voice.pace || 1) - 1);
    return missing > 0 && long(rest.slice(0, missing)) > Math.min(15, 1 + 1.3 * behind);
  }

  /** The part being played and how far into it, in real seconds. */
  position() {
    if (!this.playing || !this.context) return this.head;
    const now = this.context.currentTime - (this.context.outputLatency || 0);
    let entry = null;
    for (const a of this.ahead) if (a.t0 <= now) entry = a;
    if (!entry) return this.ahead.length ? { k: this.ahead[0].k, off: Math.max(this.head.k === this.ahead[0].k ? this.head.off : 0, 0) } : this.head;
    const part = this.parts[entry.k];
    return { k: entry.k, off: Math.min(now - entry.t0, part.length + part.pause) };
  }

  /** Now, in film time. */
  time() {
    const { k, off } = this.position();
    const p = this.parts[k];
    if (!p) return 0;
    if (off < p.length) return p.start + (off / p.length) * (p.end - p.start);
    return Math.min(p.next, p.end + (off - p.length));
  }

  seek(/** @type {number} */ t) {
    const was = this.playing;
    if (was) this.pause();
    t = Math.max(0, Math.min(t, this.duration));
    let k = this.parts.length - 1;
    while (k > 0 && this.parts[k].start > t) k--;
    const p = this.parts[k];
    this.head = { k, off: t < p.end ? ((t - p.start) / Math.max(0.001, p.end - p.start)) * p.length : p.length + (t - p.end) };
    if (was && t < this.duration - 0.05) this.play();
    this.dispatchEvent(new Event('change'));
  }

  close() {
    this.pause();
    this.closed = true;
  }
}

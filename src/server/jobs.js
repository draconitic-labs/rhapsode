// @ts-check
/**
 * Jobs: narrating and rendering take minutes, so they run in the background, one at a time.
 * One at a time is deliberate. Parallel narration and rendering can run a machine out of memory,
 * and a voice model and a frame renderer would also compete for the same graphics card.
 */
import { randomUUID } from 'node:crypto';

/**
 * @typedef {Object} Job
 * @property {string} id
 * @property {'voice'|'render'|'audio'} kind  Narration only, a video, or the narration as a finished audio file.
 * @property {string} key    Document key.
 * @property {string} title
 * @property {'queued'|'running'|'done'|'failed'|'cancelled'|'dismissed'} status
 * @property {{ stage: string, done: number, total: number, at: number, from?: number }} progress  `at` is when the stage began and `from` how much was done then.
 * @property {string[]} steps  The stages it goes through, in order.
 * @property {string} [voice]  Who speaks, in words.
 * @property {number} order  Place in the queue; smaller is sooner.
 * @property {string} [error]
 * @property {unknown} [result]
 * @property {number} createdAt
 * @property {number} [startedAt]
 * @property {number} [finishedAt]
 */

/** @typedef {(ctx: { signal: AbortSignal, progress: (stage: string, done: number, total: number) => void, job: Job }) => Promise<unknown>} RunJob */

/** The stages of each kind of job. `frames` and `encode` are only reached by a video. */
const STEPS = { voice: ['voice', 'loudness'], audio: ['voice', 'loudness', 'encode'], render: ['voice', 'loudness', 'frames', 'encode'] };

export class Jobs {
  constructor() {
    /** @type {Job[]} */
    this.list = [];
    /** @type {Map<string, { run: RunJob, abort: AbortController }>} */
    this.work = new Map();
    /** What ended jobs did, so that they can be tried again. @type {Map<string, RunJob>} */
    this.ended = new Map();
    /** @type {Set<(job: Job) => void>} */
    this.listeners = new Set();
    this.busy = false;
    this.from = 0;
    this.count = 0;
  }

  /**
   * @param {'voice'|'render'|'audio'} kind
   * @param {string} key
   * @param {string} title
   * @param {RunJob} run
   * @param {{ voice?: string, steps?: string[] }} [about]
   * @returns {Job}
   */
  add(kind, key, title, run, about = {}) {
    /** @type {Job} */
    const job = { id: randomUUID().slice(0, 8), kind, key, title, status: 'queued', progress: { stage: 'waiting', done: 0, total: 0, at: Date.now() }, steps: STEPS[kind], ...about, order: ++this.count, createdAt: Date.now() };
    this.list.push(job);
    this.work.set(job.id, { run, abort: new AbortController() });
    this.emit(job);
    this.next();
    return job;
  }

  /** True while a job for this document is waiting or running. */
  active(key) {
    return this.list.some((j) => j.key === key && (j.status === 'queued' || j.status === 'running'));
  }

  cancel(id) {
    const job = this.list.find((j) => j.id === id);
    const work = this.work.get(id);
    if (!job || !work || job.status === 'done' || job.status === 'failed') return;
    work.abort.abort();
    if (job.status === 'queued') this.finish(job, 'cancelled');
  }

  /** Jobs still waiting, in the order they will run. */
  waiting() {
    return this.list.filter((j) => j.status === 'queued').sort((a, b) => a.order - b.order);
  }

  /** Moves a waiting job one place sooner (-1) or later (1), or to the front (-Infinity). */
  move(id, by) {
    const line = this.waiting();
    const from = line.findIndex((j) => j.id === id);
    if (from === -1) return;
    const to = Math.max(0, Math.min(line.length - 1, from + by));
    const orders = line.map((j) => j.order);
    line.splice(to, 0, ...line.splice(from, 1));
    line.forEach((job, i) => {
      if (job.order === orders[i]) return;
      job.order = orders[i];
      this.emit(job);
    });
  }

  /** Puts a failed or cancelled job at the end of the queue again. @returns {Job | undefined} */
  retry(id) {
    const job = this.list.find((j) => j.id === id);
    const run = this.ended.get(id);
    if (!job || !run || (job.status !== 'failed' && job.status !== 'cancelled')) return undefined;
    this.dismiss(id);
    return this.add(job.kind, job.key, job.title, run, { voice: job.voice, steps: job.steps });
  }

  /** Takes a job that has ended out of the list. */
  dismiss(id) {
    const job = this.list.find((j) => j.id === id);
    if (!job || job.status === 'queued' || job.status === 'running') return;
    job.status = 'dismissed';
    this.list = this.list.filter((j) => j !== job);
    this.ended.delete(id);
    this.emit(job);
  }

  /** @param {(job: Job) => void} listener */
  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(job) {
    for (const listener of this.listeners) listener(job);
  }

  finish(job, status, error) {
    job.status = status;
    job.error = error;
    job.finishedAt = Date.now();
    const work = this.work.get(job.id);
    if (work && status !== 'done') this.ended.set(job.id, work.run);
    this.work.delete(job.id);
    this.emit(job);
  }

  async next() {
    if (this.busy) return;
    const job = this.waiting()[0];
    if (!job) return;
    const work = this.work.get(job.id);
    if (!work) return;
    this.busy = true;
    job.status = 'running';
    job.startedAt = Date.now();
    this.emit(job);
    let last = 0;
    try {
      job.result = await work.run({
        signal: work.abort.signal,
        job,
        progress: (stage, done, total) => {
          const same = job.progress.stage === stage;
          job.progress = { stage, done, total, at: same ? job.progress.at : Date.now() };
          // A stage that begins partly done (audio kept from before) is timed from where it began.
          if (!same) this.from = done;
          job.progress.from = this.from;
          // At most ten updates a second reach the interface.
          const now = Date.now();
          if (!same || now - last > 100 || done === total) {
            last = now;
            this.emit(job);
          }
        },
      });
      this.finish(job, 'done');
    } catch (err) {
      const aborted = work.abort.signal.aborted;
      this.finish(job, aborted ? 'cancelled' : 'failed', aborted ? undefined : /** @type {Error} */ (err).message);
    } finally {
      this.busy = false;
      this.next();
    }
  }
}

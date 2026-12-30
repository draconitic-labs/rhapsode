// @ts-check
/** The queue: one job at a time, in an order that can be changed, and a failed job can be tried again. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Jobs } from '../src/server/jobs.js';

const soon = () => new Promise((r) => setTimeout(r, 5));

test('jobs run one at a time, in an order that can be changed', async () => {
  const jobs = new Jobs();
  const ran = [];
  let release = () => {};
  const held = new Promise((r) => (release = () => r(undefined)));
  jobs.add('voice', 'a', 'a', async () => (await held, ran.push('a')));
  const b = jobs.add('voice', 'b', 'b', async () => ran.push('b'));
  const c = jobs.add('voice', 'c', 'c', async () => ran.push('c'));
  const d = jobs.add('voice', 'd', 'd', async () => ran.push('d'));
  assert.deepEqual(jobs.waiting().map((j) => j.key), ['b', 'c', 'd']);
  jobs.move(d.id, -Infinity);
  jobs.move(b.id, 1);
  assert.deepEqual(jobs.waiting().map((j) => j.key), ['d', 'c', 'b']);
  jobs.move(c.id, 99);
  jobs.move('no such job', 1);
  jobs.cancel(b.id);
  assert.deepEqual(jobs.waiting().map((j) => j.key), ['d', 'c']);
  release();
  await soon();
  assert.deepEqual(ran, ['a', 'd', 'c']);
});

test('a job reports its stage, when it began and how much was already done', async () => {
  const jobs = new Jobs();
  const seen = [];
  jobs.subscribe((job) => seen.push({ ...job.progress }));
  const job = jobs.add('render', 'a', 'a', async ({ progress }) => {
    progress('voice', 40, 100);
    progress('voice', 100, 100);
    progress('frames', 0, 10);
  }, { voice: 'Someone' });
  await soon();
  assert.deepEqual(job.steps, ['voice', 'loudness', 'frames', 'encode']);
  assert.equal(job.voice, 'Someone');
  assert.deepEqual(seen.filter((p) => p.stage === 'voice').map((p) => [p.done, p.from]), [[40, 40], [100, 40]]);
  assert.deepEqual(seen.filter((p) => p.stage === 'frames' && p.done === 0).map((p) => p.from), [0, 0]);
});

test('a failed job can be tried again or dismissed', async () => {
  const jobs = new Jobs();
  let tries = 0;
  const job = jobs.add('voice', 'a', 'a', async () => {
    if (++tries === 1) throw new Error('the card fell over');
  });
  await soon();
  assert.equal(job.status, 'failed');
  assert.equal(job.error, 'the card fell over');
  const again = jobs.retry(job.id);
  assert.equal(job.status, 'dismissed');
  await soon();
  assert.equal(again?.status, 'done');
  assert.equal(jobs.retry(again?.id), undefined, 'a job that worked is not tried again');
  jobs.dismiss(again?.id);
  assert.deepEqual(jobs.list, []);
});

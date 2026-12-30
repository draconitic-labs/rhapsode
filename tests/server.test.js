// @ts-check
/** The local server: what it serves, and what it refuses. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { homedir } from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

// Settings for this run only, so that opening files here does not fill the user's list of recent ones.
const cache = process.env.RHAPSODE_CACHE ?? path.join(homedir(), '.cache', 'rhapsode');
mkdirSync(cache, { recursive: true });
process.env.RHAPSODE_CONFIG = path.join(mkdtempSync(path.join(cache, 'test-server-')), 'config');
const { startServer } = await import('../src/server/server.js');

const sample = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'sample.md');
/** @type {Awaited<ReturnType<typeof startServer>>} */
let server;
/** @type {any} */
let doc;

const post = (url, body) => fetch(server.url + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

before(async () => {
  server = await startServer();
  doc = await (await post('/api/open', { path: sample })).json();
});
after(() => server.close());

test('opening a file returns its summary and a plan the player can draw', async () => {
  assert.equal(doc.title, 'Damped motion in five minutes');
  assert.equal(doc.blocks.math, 1);
  assert.ok(doc.words > 150);
  const plan = await (await fetch(`${server.url}/api/doc/${doc.key}/plan`)).json();
  assert.equal(plan.look.composition, 'scenes');
  assert.equal(plan.scenes.length, 10);
  assert.equal(plan.stage.width, 1920);
  const script = await (await fetch(`${server.url}/api/doc/${doc.key}/script`)).json();
  assert.equal(script.cues.length, script.utterances.length);
});

test('the interface, the player and their fonts are served', async () => {
  for (const url of ['/ui/', '/ui/ui.js', '/player/', '/player/player.css', '/fonts/Archivo.woff2', '/vendor/katex/katex.min.css', '/assets/icon.svg']) {
    const res = await fetch(server.url + url);
    assert.equal(res.status, 200, url);
    await res.arrayBuffer();
  }
});

test('engines are listed with their voices and whether they can run', async () => {
  const { engines } = await (await fetch(`${server.url}/api/engines`)).json();
  const piper = engines.find((e) => e.id === 'piper');
  assert.ok(piper);
  assert.equal(typeof piper.status.ok, 'boolean');
});

test('only the figures of an open document are served from disk', async () => {
  const plan = await (await fetch(`${server.url}/api/doc/${doc.key}/plan`)).json();
  const src = /src="([^"]+)"/.exec(plan.scenes.flatMap((s) => s.items ?? []).find((i) => i.kind === 'figure').html)?.[1].replaceAll('&amp;', '&');
  assert.equal((await fetch(server.url + src)).status, 200);
  assert.equal((await fetch(`${server.url}/api/doc/${doc.key}/asset?p=${encodeURIComponent('/etc/hostname')}`)).status, 404);
  assert.equal((await fetch(`${server.url}/ui/..%2Fpackage.json`)).status, 403);
  assert.equal((await fetch(`${server.url}/api/doc/nothing/plan`)).status, 404);
});

test('a file that is not Markdown is refused', async () => {
  const res = await post('/api/open', { path: '/etc/hostname' });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /not a Markdown file/);
});

test('requests from other sites are refused', async () => {
  const cross = await fetch(`${server.url}/api/open`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://example.com' }, body: JSON.stringify({ path: sample }) });
  assert.equal(cross.status, 403);
  // A page elsewhere that resolves its own name to this machine sends its own Host.
  const status = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: server.port, path: '/api/engines', headers: { host: 'example.com' } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on('error', reject);
  });
  assert.equal(status, 403);
});

test('a block left out of one document is listed and can be put back', async () => {
  const before = await (await post('/api/open', { path: sample })).json();
  const { utterances } = await (await fetch(`${server.url}/api/doc/${before.key}/script`)).json();
  const block = utterances.find((u) => u.spoken.startsWith('Regime:')).blockId;
  const without = await (await post(`/api/doc/${before.key}/own`, { skip: [block] })).json();
  assert.equal(without.dropped.length, 1);
  assert.equal(without.dropped[0].kind, 'table');
  assert.match(without.dropped[0].text, /Underdamped/);
  assert.ok(without.utterances < before.utterances);
  const back = await (await post(`/api/doc/${before.key}/own`, { skip: [] })).json();
  assert.equal(back.utterances, before.utterances);
});

test('files opened in the studio are remembered, and others are not', async () => {
  assert.deepEqual(await (await fetch(`${server.url}/api/recent`)).json(), []);
  await post('/api/open', { path: sample, remember: true });
  const list = await (await fetch(`${server.url}/api/recent`)).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].path, sample);
  assert.equal(list[0].title, 'Damped motion in five minutes');
});

test('the studio can ask which sentences a voice has already spoken', async () => {
  const { engines, auto } = await (await fetch(`${server.url}/api/engines`)).json();
  assert.ok(auto.engine === null || engines.some((e) => e.id === auto.engine));
  const any = engines.find((e) => e.voices.length);
  if (!any) return;
  const said = await (await fetch(`${server.url}/api/doc/${doc.key}/ready?engine=${any.id}&voice=${any.voices[0].id}&speed=1`)).json();
  assert.equal(said.engine, any.id);
  assert.equal(said.total, Object.keys(said.ready).length);
  assert.ok(said.done <= said.total && said.total > 12);
});

test('an oversized batch and a relative output folder give actionable errors', async () => {
  const batch = await post('/api/batch', { paths: Array(501).fill(sample) });
  assert.equal(batch.status, 400);
  assert.match((await batch.json()).error, /500/);
  assert.deepEqual(await (await fetch(server.url + '/api/jobs')).json(), []);
  const folders = await post('/api/settings', { outputDir: 'relative' });
  assert.equal(folders.status, 400);
  assert.match((await folders.json()).error, /full path/);
});

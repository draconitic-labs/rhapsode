// @ts-check
/**
 * Voices are plug and play: an engine is a folder with an `engine.json`, and nothing here names a
 * model. The engines in these tests are small Node programs in a settings folder of their own.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { createServer } from 'node:http';
import path from 'node:path';
import { test } from 'node:test';

const cache = process.env.RHAPSODE_CACHE ?? path.join(homedir(), '.cache', 'rhapsode');
mkdirSync(cache, { recursive: true });
const scratch = mkdtempSync(path.join(cache, 'test-engines-'));
process.env.RHAPSODE_CONFIG = path.join(scratch, 'config');
const { checkManifest, chooseEngine, engineStatus, getEngine, listEngines, listVoices, passedOver, pickVoice, synthesize } = await import('../src/voice/engines.js');
const { cardEnv } = await import('../src/gpu.js');

/** Puts an engine in the user's folder. */
function add(id, manifest, files = {}) {
  const dir = path.join(scratch, 'config', 'engines', id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'engine.json'), JSON.stringify({ name: id, voices: [{ id: 'v', name: 'V' }], ...manifest }));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
}

const here = { kind: 'batch', command: [process.execPath, '{engineDir}/worker.mjs', '{job}'] };

test('every engine that comes with Rhapsode has a valid description', () => {
  const names = readdirSync(new URL('../engines/', import.meta.url), { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(new URL(`../engines/${e.name}/engine.json`, import.meta.url)));
  assert.ok(names.length >= 2, 'piper and kokoro');
  for (const { name } of names) {
    const manifest = JSON.parse(readFileSync(new URL(`../engines/${name}/engine.json`, import.meta.url), 'utf8'));
    const clean = checkManifest(manifest);
    for (const key of Object.keys(manifest)) assert.ok(key in clean, `${name}: "${key}" survives being saved from the studio`);
  }
});

test('auto takes the best voice that can run, and a better one needs only a folder', () => {
  add('good', { ...here, rank: 100 });
  assert.equal(chooseEngine('auto').id, 'good');
  add('better', { ...here, rank: 200 });
  assert.equal(chooseEngine('auto').id, 'better');
  add('best', { ...here, rank: 300, requires: ['/nowhere/at/all'] });
  assert.equal(chooseEngine('auto').id, 'better', 'one that cannot run is passed over');
  assert.deepEqual(passedOver(chooseEngine('auto')).map((e) => [e.name, e.reason]), [['best', 'Missing: /nowhere/at/all']]);
  assert.equal(chooseEngine('best').id, 'best', 'naming an engine uses it, ready or not');
  assert.equal(chooseEngine('good').id, 'good');
});

test('a check that fails, and a card too small, are reasons an engine cannot run', () => {
  add('checked', { ...here, rank: 400, check: [process.execPath, '-e', 'console.error("no card"); process.exit(1)'] });
  assert.match(engineStatus(getEngine('checked')).reason ?? '', /no card/);
  add('huge', { ...here, rank: 500, memoryMiB: 4_000_000 });
  assert.match(engineStatus(getEngine('huge')).reason ?? '', /^Needs 3906(\.\d)? GB of graphics memory/);
  assert.equal(chooseEngine('auto').id, 'better');
});

test('a speech server is chosen by itself only when it has a rank and is answering', async () => {
  add('server', { kind: 'http-openai', baseUrl: 'http://127.0.0.1:9', rank: 900 });
  assert.match(engineStatus(getEngine('server')).reason ?? '', /No server is answering/);
  assert.equal(chooseEngine('auto').id, 'better');
  let most = 0;
  let now = 0;
  const voices = new Set();
  const http = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    voices.add(JSON.parse(body).voice);
    most = Math.max(most, ++now);
    await new Promise((r) => setTimeout(r, 40));
    now--;
    res.end('sound');
  });
  await new Promise((r) => http.listen(0, '127.0.0.1', () => r(undefined)));
  const baseUrl = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (http.address()).port}`;
  try {
    add('unranked', { kind: 'http-openai', baseUrl, voices: [] });
    assert.equal(engineStatus(getEngine('unranked')).ok, true);
    assert.equal(chooseEngine('auto').id, 'better', 'one without a rank is not');
    add('ranked', { kind: 'http-openai', baseUrl, voices: [], rank: 950, parallel: 2 });
    assert.equal(chooseEngine('auto').id, 'ranked');
    const out = path.join(scratch, 'served');
    mkdirSync(out);
    const items = Array.from({ length: 6 }, (_, i) => ({ key: `s${i}`, text: `${i}`, out: path.join(out, `${i}.wav`) }));
    await synthesize(getEngine('ranked'), { voice: pickVoice(getEngine('ranked')), speed: 1, items });
    assert.equal(readFileSync(items[5].out, 'utf8'), 'sound');
    assert.equal(most, 2, 'two sentences at once');
    assert.deepEqual([...voices], [undefined], 'a server that sets its own voice is not sent one');
  } finally {
    http.close();
  }
  // Gone again: what follows expects the engines before it.
  add('ranked', { kind: 'http-openai', baseUrl: 'http://127.0.0.1:9', rank: 950 });
});

test('two cards share one job and each sentence is spoken once', async () => {
  add(
    'pair',
    { ...here, cards: ['GPU-one', 'GPU-two'] },
    {
      'worker.mjs': `
        import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
        import path from 'node:path';
        const job = JSON.parse(readFileSync(process.argv[2], 'utf8'));
        for (const item of job.items) {
          if (!existsSync(item.out)) {
            writeFileSync(item.out, 'sound');
            appendFileSync(path.join(path.dirname(item.out), 'who.txt'), process.env.CUDA_VISIBLE_DEVICES + ' ' + item.key + '\\n');
            await new Promise((r) => setTimeout(r, 60));
          }
          console.log(JSON.stringify({ done: item.key }));
        }`,
    },
  );
  const out = path.join(scratch, 'out');
  mkdirSync(out);
  const items = Array.from({ length: 20 }, (_, i) => ({ key: `k${i}`, text: `${i}`, out: path.join(out, `${i}.wav`) }));
  /** @type {number[]} */
  const seen = [];
  await synthesize(getEngine('pair'), { voice: { id: 'v', name: 'V' }, speed: 1, items }, { onProgress: (done, total) => (assert.equal(total, 20), seen.push(done)) });
  assert.deepEqual(seen, Array.from({ length: 20 }, (_, i) => i + 1), 'progress counts each sentence once');
  const who = readFileSync(path.join(out, 'who.txt'), 'utf8').trim().split('\n').map((l) => l.split(' '));
  assert.ok(who.length <= 21, 'at most the sentence where they meet is spoken twice');
  assert.deepEqual([...new Set(who.map((w) => w[0]))].sort(), ['GPU-one', 'GPU-two']);
  const single = { key: 'last', text: 'last', out: path.join(out, 'last.wav') };
  await synthesize(getEngine('pair'), { voice: { id: 'v', name: 'V' }, speed: 1, items: [single] });
  assert.match(readFileSync(path.join(out, 'who.txt'), 'utf8'), /GPU-one last\n$/);
  assert.ok(!readdirSync(out).some((f) => f.startsWith('job-')), 'job files are tidied away');
});

test('one card failing does not lose a narration the other can finish', async () => {
  add(
    'half',
    { ...here, cards: ['GPU-bad', 'GPU-good'] },
    {
      'worker.mjs': `
        import { readFileSync, writeFileSync } from 'node:fs';
        if (process.env.CUDA_VISIBLE_DEVICES === 'GPU-bad') { console.error('card fell over'); process.exit(1); }
        const job = JSON.parse(readFileSync(process.argv[2], 'utf8'));
        for (const item of job.items) { writeFileSync(item.out, 'sound'); console.log(JSON.stringify({ done: item.key })); }`,
    },
  );
  const out = path.join(scratch, 'half-out');
  mkdirSync(out);
  const items = [0, 1, 2].map((i) => ({ key: `k${i}`, text: `${i}`, out: path.join(out, `${i}.wav`) }));
  await synthesize(getEngine('half'), { voice: { id: 'v', name: 'V' }, speed: 1, items });
  assert.ok(items.every((i) => existsSync(i.out)));
});

test('a voice can be a recording found by a pattern', () => {
  const dir = path.join(scratch, 'recordings');
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'ada.wav'), '');
  add('clone', { ...here, voices: undefined, voicesFrom: { glob: path.join(dir, '*.wav') } });
  assert.deepEqual(listVoices(getEngine('clone')), [{ id: 'ada', name: 'ada', path: path.join(dir, 'ada.wav') }]);
  assert.equal(pickVoice(getEngine('clone'), 'someone else').id, 'ada');
});

test('mistakes in a description are named', () => {
  const ok = { name: 'X', kind: 'batch', command: ['x', '{job}'], voices: [{ id: 'v' }] };
  assert.throws(() => checkManifest({ ...ok, command: ['x'] }), /\{job\}/);
  assert.throws(() => checkManifest({ ...ok, cards: 7 }), /"cards"/);
  assert.throws(() => checkManifest({ ...ok, memoryMiB: -1 }), /"memoryMiB"/);
  assert.equal(checkManifest({ ...ok, cards: 'all', memoryMiB: '6000' }).memoryMiB, 6000);
});

test('programs that use the card are given an environment, or none', () => {
  const { env } = cardEnv();
  assert.ok(Object.keys(env).every((k) => k === 'LD_LIBRARY_PATH'));
  if (env.LD_LIBRARY_PATH) assert.ok(existsSync(path.join(env.LD_LIBRARY_PATH.split(':')[0], 'libcuda.so.1')));
  assert.ok(listEngines().length > 4);
});

test('changing pace reuses the normal recording, and switching server models makes new speech', async () => {
  const { speakSample } = await import('../src/voice/timeline.js');
  const { WavWriter } = await import('../src/voice/wav.js');
  const recording = path.join(scratch, 'reference.wav');
  const wav = new WavWriter(recording, 16000);
  wav.write(Float32Array.from({ length: 32000 }, (_, i) => Math.sin(i * Math.PI / 40) / 2));
  wav.close();
  const models = [];
  const http = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    models.push(JSON.parse(body).model);
    res.end(readFileSync(recording));
  });
  await new Promise((r) => http.listen(0, '127.0.0.1', () => r(undefined)));
  const port = /** @type {import('node:net').AddressInfo} */ (http.address()).port;
  const manifest = { kind: 'http-openai', baseUrl: `http://127.0.0.1:${port}`, pace: 'atempo', model: 'first' };
  try {
    add('paced', manifest);
    const opts = { engine: 'paced', text: 'Compare these words.' };
    const normal = await speakSample(opts);
    const fast = await speakSample({ ...opts, speed: 1.25 });
    assert.ok(Math.abs(normal.seconds / fast.seconds - 1.25) < 0.03);
    assert.ok((await speakSample({ ...opts, speed: 1.25 })).cached);
    add('paced', { ...manifest, model: 'second' });
    assert.equal((await speakSample(opts)).cached, false);
    assert.deepEqual(models, ['first', 'second']);
  } finally {
    http.close();
  }
});

/**
 * The browser version in Safari, on a Mac:  npm run web && node tests/safari.mjs mac|iphone [address]
 *
 * `iphone` uses the iOS Simulator that comes with Xcode. Pictures and what was found go into
 * safari-<device>/. Needs `sudo safaridriver --enable` once.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [device = 'mac', given] = process.argv.slice(2);
const OUT = `safari-${device}`;
mkdirSync(OUT, { recursive: true });
const ROOT = path.resolve('dist/web');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.m4a': 'audio/mp4', '.woff2': 'font/woff2', '.ttf': 'font/ttf' };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** What the page under test has handed over: the film it saved as one web page. */
let saved = Buffer.alloc(0);
const server = http.createServer(async (req, res) => {
  if (req.url === '/saved.html') {
    if (req.method === 'PUT') {
      const parts = [];
      for await (const part of req) parts.push(part);
      saved = Buffer.concat(parts);
    }
    return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(req.method === 'PUT' ? '' : saved);
  }
  if (req.url === '/plain.html') return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Plain</title><body style="background:#246;color:#fff;font:60px sans-serif">Plain words');
  const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(ROOT, name.endsWith('/') ? name + 'index.html' : name);
  if (!file.startsWith(ROOT) || !existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'content-length': statSync(file).size,
    'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp',
  });
  createReadStream(file).pipe(res);
}).listen(0);
await new Promise((r) => server.once('listening', r));
const address = given ?? `http://localhost:${server.address().port}/`;

// ───────────────────────────── Safari ─────────────────────────────

const PORT = 4723;
const driver = spawn('safaridriver', ['-p', String(PORT)], { stdio: 'inherit' });
let session = '';
async function ask(method, where, body) {
  const res = await fetch(`http://localhost:${PORT}/session${session && `/${session}`}${where}`, { method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(300_000) });
  const { value } = await res.json();
  if (value?.error) throw new Error(`${value.error}: ${value.message}`);
  return value;
}
const run = (script, ...args) => ask('POST', '/execute/sync', { script, args });
/** A press the way a person makes one. The simulator has no finger for the driver to use, so there the page is told. */
async function press(css) {
  if (device === 'iphone') return run('document.querySelector(arguments[0]).click()', css);
  await ask('POST', `/element/${Object.values(await ask('POST', '/element', { using: 'css selector', value: css }))[0]}/click`, {});
}
/** On a Mac the driver's own picture leaves out what the graphics card draws, so the screen is photographed. */
const picture = async (name) => (device === 'mac' ? execFileSync('screencapture', ['-x', path.join(OUT, `${name}.png`)]) : writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await ask('GET', '/screenshot'), 'base64')));
async function until(what, script, seconds, every = 500) {
  const end = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < end) {
    last = await run(script);
    if (last) return last;
    await pause(every);
  }
  throw new Error(`Waited ${seconds} s for ${what}. The page says: ${await run('return [document.getElementById("status")?.textContent, document.getElementById("note")?.textContent, document.getElementById("save-status")?.textContent].join(" / ")')}`);
}

const found = [];
async function check(what, work) {
  const began = Date.now();
  let line;
  try {
    line = `ok    ${what}: ${JSON.stringify(await work())}`;
  } catch (err) {
    process.exitCode = 1;
    line = `FAIL  ${what}: ${err.message}`;
  }
  line += `  (${((Date.now() - began) / 1000).toFixed(1)} s)`;
  console.log(line);
  found.push(line);
}

for (let i = 0; ; i++) {
  try {
    await fetch(`http://localhost:${PORT}/status`);
    break;
  } catch (err) {
    if (i > 40) throw err;
    await pause(250);
  }
}
const wanted = device === 'iphone' ? { browserName: 'safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceType': 'iPhone', 'webkit:alwaysAllowAutoplay': true } : { browserName: 'safari' };
for (let i = 0; !session; i++) {
  try {
    const made = await ask('POST', '', { capabilities: { alwaysMatch: wanted } });
    session = made.sessionId;
    console.log(JSON.stringify(made.capabilities));
    found.push(JSON.stringify(made.capabilities));
  } catch (err) {
    console.log(err.message);
    if (i > 5) throw err;
    await pause(15_000);
  }
}

try {
  if (device === 'mac') await ask('POST', '/window/rect', { width: 1440, height: 950 });
  // First a page with nothing special in it, to tell what this machine can show at all.
  await ask('POST', '/url', { url: `http://localhost:${server.address().port}/plain.html` });
  await pause(1500);
  await picture('0-plain');
  await ask('POST', '/url', { url: address });
  const state = 'const s = window.rhapsodeApp?.state, n = s?.narrator;';

  await check('the page opens on a film', async () => {
    const title = await until('the first film', `${state} return n && document.querySelector("#stage iframe:not(.next)") && document.getElementById("title").textContent`, 60);
    await pause(1500);
    await picture('1-open');
    return title;
  });
  await check('what it has', () => run('return { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, isolated: window.crossOriginIsolated, cores: navigator.hardwareConcurrency, videoEncoder: "VideoEncoder" in window, audioEncoder: "AudioEncoder" in window, agent: navigator.userAgent }'));
  await check('nothing runs past the side', async () => {
    const wide = await run('return [document.documentElement.scrollWidth, innerWidth]');
    if (wide[0] > wide[1] + 1) throw new Error(wide.join(' > '));
    return wide;
  });
  await check('the film plays with its recording', async () => {
    await press('#poster-play');
    await until('the film to move', `${state} return n.playing && n.time() > 1`, 30);
    const a = await run(`${state} return [n.time(), performance.now(), document.getElementById("stage").querySelector("iframe").contentWindow.rhapsode.signatureAt(n.time())]`);
    await pause(4000);
    await picture('2-playing');
    const b = await run(`${state} return [n.time(), performance.now()]`);
    const ratio = (b[0] - a[0]) / ((b[1] - a[1]) / 1000);
    if (ratio < 0.9 || ratio > 1.1) throw new Error(`film time ran at ${ratio.toFixed(2)} of the clock`);
    return { ratio: +ratio.toFixed(3) };
  });
  await check('it pauses and moves', async () => {
    await press('#play');
    if (await run(`${state} return n.playing`)) throw new Error('still playing');
    await run(`${state} n.seek(40)`);
    await pause(500);
    await picture('3-later');
    return run(`${state} return n.time()`);
  });
  await check('every look is drawn', async () => {
    for (const look of ['folio', 'drafting', 'marquee', 'nocturne']) {
      await run(`document.querySelector('[value="${look}"]').click()`);
      await until(look, `return document.querySelector("#stage iframe:not(.next)")?.contentDocument.getElementById("stage").dataset.theme === "${look}"`, 60);
      await pause(700);
      await picture(`4-${look}`);
    }
    return true;
  });
  await check('it is saved as one web page', async () => {
    await run('const make = URL.createObjectURL; URL.createObjectURL = (b) => { if (b.type === "text/html") window.savedPage = b; return make.call(URL, b); }');
    await press('#save');
    await until('the box', 'return document.getElementById("saving").open', 30);
    await pause(500);
    await picture('5-save');
    await press('#save-page');
    const said = await until('the file', 'const s = document.getElementById("save-status").textContent; return s.startsWith("Saved") && s', 120);
    await press('#save-close');
    await run('fetch("/saved.html", { method: "PUT", body: window.savedPage }).then(() => (window.handedOver = true))');
    await until('the page to be handed over', 'return window.handedOver', 60);
    return said;
  });
  await check('its own words are spoken', async () => {
    await run('const t = document.getElementById("text"); t.value = "# A note\\n\\nThe area of a circle of radius $r$ is $\\\\pi r^2$.\\n\\n| Shape | Sides |\\n|---|---|\\n| Square | 4 |\\n\\nThat is all."; t.dispatchEvent(new Event("input"))');
    await until('the note', 'return document.getElementById("title").textContent === "A note"', 60);
    await press('#play');
    await until('the voice', `${state} return n.done >= 1`, 240, 1000);
    await until('every sentence', `${state} return n.done === n.total`, 240, 1000);
    await until('the film to move', `${state} return n.time() > 1`, 60);
    await pause(1500);
    await picture('6-own');
    return run(`${state} return { sentences: n.total, seconds: n.parts.reduce((s, p) => s + p.length, 0) }`);
  });
  await check('the sound is saved', async () => {
    await press('#save');
    await until('the box', 'return document.getElementById("saving").open', 30);
    await press('#save-sound');
    return until('the file', 'const s = document.getElementById("save-status").textContent; return s.startsWith("Saved") && s', 120);
  });
  await check('the saved page plays', async () => {
    if (!saved.length) throw new Error('no page was saved');
    await ask('POST', '/url', { url: `http://localhost:${server.address().port}/saved.html` });
    await until('the film', 'return document.documentElement.classList.contains("live")', 60);
    await pause(500);
    await picture('7-saved');
    await press('.start');
    await until('it to move', 'return document.querySelector("audio").currentTime > 1', 30);
    const a = await run('return [document.querySelector("audio").currentTime, performance.now()]');
    await pause(6000);
    await press('.captions');
    await pause(300);
    await picture('8-saved-playing');
    const b = await run('return [document.querySelector("audio").currentTime, performance.now()]');
    const wide = await run('return [document.documentElement.scrollWidth, innerWidth]');
    if (wide[0] > wide[1] + 1) throw new Error(`runs past the side: ${wide.join(' > ')}`);
    return { ratio: +((b[0] - a[0]) / ((b[1] - a[1]) / 1000)).toFixed(3), words: await run('return document.querySelector(".now")?.textContent') };
  });
} finally {
  writeFileSync(path.join(OUT, 'found.txt'), found.join('\n') + '\n');
  await ask('DELETE', '').catch(() => {});
  driver.kill();
  server.close();
}

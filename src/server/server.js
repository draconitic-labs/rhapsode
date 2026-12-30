// @ts-check
/**
 * The local server. It serves the interface and the player, and exposes the pipeline to them.
 * It listens on this machine only, refuses requests that did not come from its own pages, and
 * serves no file outside Rhapsode's folders except the figures of a document that is open.
 *
 *   GET  /api/library?q=&root=     Markdown files, newest first
 *   GET  /api/browse?dir=          one folder: its folders and its Markdown files
 *   GET  /api/recent               files opened lately
 *   POST /api/open {path}          open a document; returns its key and a summary
 *   GET  /api/doc/:key             the summary again
 *   GET  /api/doc/:key/plan        the plan the player draws
 *   GET  /api/doc/:key/script      what is said, and when
 *   GET  /api/doc/:key/audio       the narration, once voiced
 *   GET  /api/doc/:key/asset?p=    a figure of that document
 *   GET  /api/doc/:key/ready?engine=&voice=&speed=   which sentences that voice has already spoken
 *   POST /api/doc/:key/own         {omit, skip, says}: chapters and blocks left out and sentences reworded, for this document
 *   POST /api/doc/:key/voice       {engine, voice, speed}; starts a job
 *   POST /api/doc/:key/render      {narrate, only, engine, voice, speed}; starts a job (`only: "audio"` for no video)
 *   POST /api/batch                {paths, only, engine, voice, speed}; one job per file
 *   GET  /api/jobs                 jobs so far
 *   POST /api/jobs/:id/cancel | retry | dismiss | move {by}
 *   GET  /api/events               server-sent events: one `job` event per job change
 *   GET  /api/videos               what has been made
 *   GET  /api/settings             the settings, their defaults, the themes, the colour ramps
 *   POST /api/settings             {"look.size": 1.1, ...}: change settings
 *   GET  /api/machine              graphics cards and the encoders that work now
 *   GET  /api/engines              voice engines, their voices and whether they can run
 *   POST /api/engines              {id?, manifest}: add an engine, or change one of the user's
 *   POST /api/engines/:id/copy     make the user's copy of an engine that comes with Rhapsode
 *   POST /api/engines/:id/remove   move one of the user's engines to the wastebasket
 *   POST /api/sample               {engine, voice, speed, text}: speak one piece of text
 *   GET  /api/sample?engine=&f=    that audio
 *   GET  /api/lexicon              the user's pronunciations
 *   POST /api/lexicon              {entries}: replace them
 *   POST /api/lexicon/read {path}  the entries of another pronunciation file, to add
 *   POST /api/reveal               {place} or {path, open}: show a folder, or play a finished file
 *   GET  /themes/:id/:file         a theme's stylesheet, fonts and picture
 *   GET  /custom/stage.css         the user's own stage styles, empty when there are none
 */
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CACHE_DIR, CONFIG_DIR, ROOT, ensureDir, expand, isForbidden, loadConfig } from '../config.js';
import { OWN_THEMES, themeFile } from '../direct/themes.js';
import * as pipeline from '../pipeline.js';
import { pickEncoder, tryEncoders } from '../render/encoders.js';
import { render, renderAudio } from '../render/render.js';
import { describeSettings, isSettingError, noteOpened, recentFiles, saveOwn, saveSettings } from '../settings.js';
import { OWN_LEXICON, readEntries, writeEntries } from '../speech/lexicon.js';
import { toCheck, wordCount } from '../speech/script.js';
import { cardEnv } from '../gpu.js';
import { OWN_ENGINES, binEngine, chooseEngine, copyEngine, engineStatus, graphicsCards, isOwn, listEngines, listVoices, manifestOf, passedOver, pickVoice, saveEngine } from '../voice/engines.js';
import { speakSample, spokenAlready } from '../voice/timeline.js';
import { Jobs } from './jobs.js';
import { browse, finished, fileAt, scanLibrary, searchLibrary } from './library.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.woff': 'font/woff', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.ico': 'image/x-icon',
};

/** A library's folder of built files, wherever npm has put it. */
const library = (/** @type {string} */ name) => path.dirname(fileURLToPath(import.meta.resolve(name)));

/** URL prefixes served from disk. */
const STATIC = [
  ['/ui/', path.join(ROOT, 'ui')],
  ['/player/', path.join(ROOT, 'player')],
  ['/fonts/', path.join(ROOT, 'assets', 'fonts')],
  ['/assets/', path.join(ROOT, 'assets')],
  ['/vendor/katex/', library('katex')],
  ['/vendor/mermaid/', library('mermaid')],
];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Sends a file, honouring byte ranges so audio can be scrubbed. */
function sendFile(req, res, file) {
  if (!existsSync(file) || !statSync(file).isFile()) throw new HttpError(404, 'Not found');
  const size = statSync(file).size;
  const headers = { 'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-cache' };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range && size > 0) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end || start >= size) throw new HttpError(416, 'Range not satisfiable');
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...headers, 'content-length': size });
  createReadStream(file).pipe(res);
}

function sendJson(res, data, status = 200) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': TYPES['.json'], 'cache-control': 'no-store' });
  res.end(body);
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1_000_000) throw new HttpError(413, 'Request too large');
  }
  try {
    return body ? JSON.parse(body) : {};
  } catch {
    throw new HttpError(400, 'The request body is not valid JSON.');
  }
}

/** What the interface needs to know about an open document. */
function summary(/** @type {pipeline.Opened} */ doc) {
  const kinds = {};
  for (const b of doc.doc.blocks) kinds[b.kind] = (kinds[b.kind] ?? 0) + 1;
  return {
    key: doc.key,
    path: doc.file,
    title: doc.doc.source.title,
    mode: doc.timeline.mode,
    engine: doc.timeline.engine ?? null,
    duration: doc.timeline.duration,
    words: wordCount(doc.script),
    utterances: doc.script.utterances.length,
    blocks: kinds,
    chapters: doc.plan.chapters,
    outline: doc.outline,
    dropped: doc.dropped,
    reworded: doc.reworded,
    rewordedUnused: doc.rewordedUnused,
    warnings: doc.doc.warnings,
    check: toCheck(doc.doc, doc.script),
  };
}

/** The voice a job was asked for, in words, for the queue. */
function whoSpeaks(/** @type {{ engine?: string, voice?: string }} */ body) {
  try {
    const engine = chooseEngine(body.engine || loadConfig().engine);
    return `${engine.name}, ${pickVoice(engine, body.voice).name}`;
  } catch {
    return undefined;
  }
}

/** What the interface needs to know about a voice engine. */
function engineInfo(/** @type {ReturnType<typeof listEngines>[number]} */ e) {
  return {
    id: e.id,
    name: e.name,
    description: e.description ?? '',
    kind: e.kind,
    status: engineStatus(e),
    voices: listVoices(e).map((v) => ({ id: v.id, name: v.name })),
    defaultVoice: e.defaultVoice ?? '',
    rank: e.rank ?? 0,
    own: isOwn(e),
    folder: e.dir,
    manifest: manifestOf(e),
  };
}

/**
 * @param {{ port?: number }} [opts]
 * @returns {Promise<{ url: string, port: number, adopt: (doc: pipeline.Opened) => void, close: () => Promise<void> }>}
 */
export async function startServer(opts = {}) {
  /** @type {Map<string, pipeline.Opened>} */
  const docs = new Map();
  const jobs = new Jobs();
  let baseUrl = '';
  scanLibrary();

  const getDoc = (key) => {
    const doc = docs.get(key);
    if (!doc) throw new HttpError(404, 'That document is not open. Open it from the library again.');
    return doc;
  };

  /**
   * Reads a file again, with the settings as they are now. While a job is working on the
   * document it is left as it is: the job's narration and frames must come from one reading.
   */
  async function openDoc(file) {
    const held = docs.get(pipeline.docKey(file));
    if (held && jobs.active(held.key)) return held;
    const doc = await pipeline.open(file).catch((err) => {
      throw new HttpError(400, err.message);
    });
    docs.set(doc.key, doc);
    return doc;
  }

  async function route(req, res) {
    const url = new URL(req.url ?? '/', baseUrl);
    const p = decodeURIComponent(url.pathname);

    // Requests must come from this server's own pages.
    const host = req.headers.host ?? '';
    if (host !== url.host) throw new HttpError(403, 'Forbidden');
    if (req.method !== 'GET' && req.headers.origin && req.headers.origin !== baseUrl) throw new HttpError(403, 'Forbidden');

    if (p === '/') {
      res.writeHead(302, { location: '/ui/' });
      return res.end();
    }
    for (const [prefix, dir] of STATIC) {
      if (!p.startsWith(prefix)) continue;
      const file = path.join(dir, p.slice(prefix.length) || 'index.html');
      if (!file.startsWith(dir + path.sep) && file !== dir) throw new HttpError(403, 'Forbidden');
      return sendFile(req, res, existsSync(file) && statSync(file).isDirectory() ? path.join(file, 'index.html') : file);
    }

    const themed = /^\/themes\/([^/]+)\/(.+)$/.exec(p);
    if (themed) {
      const file = themeFile(themed[1], themed[2]);
      if (!file) throw new HttpError(404, 'Not found');
      return sendFile(req, res, file);
    }

    if (p === '/custom/stage.css') {
      const file = path.join(CONFIG_DIR, 'stage.css');
      if (existsSync(file)) return sendFile(req, res, file);
      res.writeHead(200, { 'content-type': TYPES['.css'], 'cache-control': 'no-cache' });
      return res.end('');
    }

    if (p === '/api/library') {
      if (url.searchParams.get('refresh')) await scanLibrary();
      return sendJson(res, searchLibrary(url.searchParams.get('q') ?? '', Number(url.searchParams.get('limit') ?? 200), url.searchParams.get('root') ?? '', { from: Number(url.searchParams.get('from') ?? 0), sort: url.searchParams.get('sort') ?? '' }));
    }
    if (p === '/api/browse') {
      try {
        return sendJson(res, browse(expand(url.searchParams.get('dir') ?? '')));
      } catch (err) {
        throw new HttpError(400, /** @type {Error} */ (err).message);
      }
    }
    if (p === '/api/open' && req.method === 'POST') {
      const body = await readJson(req);
      if (typeof body.path !== 'string') throw new HttpError(400, 'Give the path of a Markdown file.');
      const doc = await openDoc(expand(body.path.trim()));
      if (body.remember) noteOpened(doc.file, doc.doc.source.title);
      return sendJson(res, summary(doc));
    }
    if (p === '/api/recent') return sendJson(res, recentFiles().flatMap((r) => {
      const file = fileAt(r.path);
      return file ? [{ ...file, title: r.title, at: r.at }] : [];
    }));

    if (p === '/api/settings') {
      if (req.method === 'POST') {
        try {
          saveSettings(await readJson(req));
        } catch (err) {
          throw isSettingError(err) ? new HttpError(400, /** @type {Error} */ (err).message) : err;
        }
      }
      return sendJson(res, describeSettings());
    }
    if (p === '/api/machine') return sendJson(res, { ...graphicsCards(), note: cardEnv().note, encoders: await tryEncoders(), automatic: await pickEncoder('auto') });
    if (p === '/api/cards') return sendJson(res, { ...graphicsCards(1500), note: cardEnv().note, busy: jobs.busy });

    if (p === '/api/engines') {
      if (req.method === 'POST') {
        const body = await readJson(req);
        try {
          const saved = saveEngine(typeof body.id === 'string' && body.id ? body.id : null, body.manifest);
          return sendJson(res, { id: saved.id });
        } catch (err) {
          throw new HttpError(400, /** @type {Error} */ (err).message);
        }
      }
      const config = loadConfig();
      // The studio is told which engine `auto` means now, so that its choices start on the one that will speak.
      let usual = config.engine;
      /** @type {{ engine: string | null, voice: string, passedOver: { name: string, reason: string }[], problem?: string }} */
      const auto = { engine: null, voice: '', passedOver: [] };
      try {
        const best = chooseEngine('auto');
        Object.assign(auto, { engine: best.id, voice: pickVoice(best).id, passedOver: passedOver(best) });
      } catch (err) {
        // Nothing can run; the interface shows why beside each engine.
        auto.problem = /** @type {Error} */ (err).message;
      }
      if (config.engine === 'auto' || !config.engine) usual = auto.engine ?? 'auto';
      return sendJson(res, { default: { engine: usual, asked: config.engine || 'auto', voice: usual === config.engine ? config.voice : '', speed: config.speed }, auto, folder: OWN_ENGINES, engines: listEngines().map(engineInfo) });
    }
    const engineMatch = /^\/api\/engines\/([^/]+)\/(copy|remove)$/.exec(p);
    if (engineMatch && req.method === 'POST') {
      try {
        if (engineMatch[2] === 'copy') copyEngine(engineMatch[1]);
        else binEngine(engineMatch[1]);
      } catch (err) {
        throw new HttpError(400, /** @type {Error} */ (err).message);
      }
      return sendJson(res, { ok: true });
    }
    if (p === '/api/sample' && req.method === 'POST') {
      // A voice model and a narration job would compete for the same card, so a sample waits its turn.
      if (jobs.busy) throw new HttpError(409, 'A video is being made. The voice can be heard when it has finished.');
      const body = await readJson(req);
      const said = await speakSample({ engine: String(body.engine ?? ''), voice: String(body.voice ?? ''), speed: Number(body.speed) || 1, text: String(body.text ?? '').slice(0, 1200) }).catch((err) => {
        throw new HttpError(400, err.message);
      });
      return sendJson(res, { ...said, file: undefined, url: `/api/sample?engine=${encodeURIComponent(said.engine)}&f=${said.name}` });
    }
    if (p === '/api/sample') {
      const engine = url.searchParams.get('engine') ?? '';
      const name = url.searchParams.get('f') ?? '';
      if (!/^[0-9a-f]{24}\.wav$/.test(name) || !listEngines().some((e) => e.id === engine)) throw new HttpError(404, 'Not found');
      return sendFile(req, res, path.join(CACHE_DIR, 'audio', engine, name));
    }

    if (p === '/api/lexicon') {
      if (req.method === 'POST') {
        const body = await readJson(req);
        if (!Array.isArray(body.entries)) throw new HttpError(400, 'Give the entries as a list.');
        try {
          return sendJson(res, { file: OWN_LEXICON, ...writeEntries(body.entries) });
        } catch (err) {
          throw new HttpError(400, /** @type {Error} */ (err).message);
        }
      }
      return sendJson(res, { file: OWN_LEXICON, ...readEntries() });
    }
    if (p === '/api/lexicon/read' && req.method === 'POST') {
      const body = await readJson(req);
      const file = path.resolve(expand(String(body.path ?? '').trim()));
      if (isForbidden(file)) throw new HttpError(400, 'That file is in a folder Rhapsode has been told not to read.');
      if (!existsSync(file) || !statSync(file).isFile()) throw new HttpError(400, `No file at ${file}.`);
      if (statSync(file).size > 8_000_000) throw new HttpError(400, 'That file is too large to be a pronunciation list.');
      return sendJson(res, readEntries(file));
    }

    if (p === '/api/videos') return sendJson(res, { ...finished(), jobs: jobs.list });
    if (p === '/api/batch' && req.method === 'POST') {
      const body = await readJson(req);
      if (!Array.isArray(body.paths) || !body.paths.length) throw new HttpError(400, 'Choose at least one file.');
      const only = body.only === 'audio' ? 'audio' : 'render';
      if (body.paths.length > 500) throw new HttpError(400, 'Choose up to 500 files per batch.');
      const voice = whoSpeaks(body);
      const started = [];
      for (const raw of body.paths) {
        const file = path.resolve(expand(String(raw)));
        // Each file is opened when its turn comes, so a long list starts at once.
        started.push(
          jobs.add(only, pipeline.docKey(file), path.basename(file).replace(/\.(md|markdown)$/i, ''), async ({ signal, progress }) => {
            const doc = await pipeline.open(file);
            docs.set(doc.key, doc);
            await pipeline.voice(doc, { engine: body.engine, voice: body.voice, speed: body.speed, signal, onProgress: progress });
            return only === 'audio' ? renderAudio(doc, { signal, onProgress: progress }) : render(doc, { baseUrl, signal, onProgress: progress });
          }, { voice }),
        );
      }
      return sendJson(res, started);
    }
    if (p === '/api/jobs') return sendJson(res, jobs.list);
    if (p === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      const unsubscribe = jobs.subscribe((job) => res.write(`event: job\ndata: ${JSON.stringify(job)}\n\n`));
      req.on('close', unsubscribe);
      return;
    }
    if (p === '/api/reveal' && req.method === 'POST') {
      const body = await readJson(req);
      const videos = path.resolve(loadConfig().outputDir);
      const places = { videos, engines: OWN_ENGINES, themes: OWN_THEMES, settings: CONFIG_DIR, cache: CACHE_DIR };
      /** @type {string} */
      let target;
      if (typeof body.place === 'string') {
        if (!(body.place in places)) throw new HttpError(400, 'No such place.');
        target = ensureDir(places[body.place]);
      } else {
        // A path is shown only when it is a finished file or the folder of a voice engine.
        target = path.resolve(String(body.path ?? ''));
        const finishedFile = target.startsWith(videos + path.sep);
        const engineFolder = listEngines().some((e) => e.dir === target);
        if (!(finishedFile || engineFolder) || !existsSync(target)) throw new HttpError(400, 'Only finished files and engine folders can be shown.');
        if (!(body.open && finishedFile) && !statSync(target).isDirectory()) target = path.dirname(target);
      }
      spawn({ darwin: 'open', win32: 'explorer' }[process.platform] ?? 'xdg-open', [target], { detached: true, stdio: 'ignore' }).unref();
      return sendJson(res, { ok: true });
    }

    const jobMatch = /^\/api\/jobs\/([a-z0-9-]+)\/(cancel|retry|dismiss|move)$/.exec(p);
    if (jobMatch && req.method === 'POST') {
      const [, id, what] = jobMatch;
      if (what === 'cancel') jobs.cancel(id);
      else if (what === 'retry') jobs.retry(id);
      else if (what === 'dismiss') jobs.dismiss(id);
      else jobs.move(id, Number((await readJson(req)).by) || 0);
      return sendJson(res, { ok: true });
    }

    const m = /^\/api\/doc\/([^/]+)(?:\/([a-z]+))?$/.exec(p);
    if (m) {
      const doc = getDoc(m[1]);
      const what = m[2] ?? '';
      if (what === '' && req.method === 'GET') return sendJson(res, summary(doc));
      if (what === 'plan') return sendJson(res, doc.plan);
      if (what === 'script') return sendJson(res, { utterances: doc.script.utterances, cues: doc.timeline.cues });
      if (what === 'ready') {
        const speed = Number(url.searchParams.get('speed')) || 1;
        return sendJson(res, spokenAlready(doc.script, { engine: url.searchParams.get('engine') ?? '', voice: url.searchParams.get('voice') ?? '', speed }));
      }
      if (what === 'audio') {
        if (!doc.timeline.audio) throw new HttpError(404, 'This document has no narration yet.');
        return sendFile(req, res, doc.timeline.audio);
      }
      if (what === 'asset') {
        // Only files this document refers to are served.
        const wanted = url.searchParams.get('p') ?? '';
        const figures = new Set();
        const collect = (blocks) => {
          for (const b of blocks) {
            if (b.kind === 'figure' && b.found) figures.add(b.src);
            if (b.kind === 'quote') collect(b.children);
          }
        };
        collect(doc.doc.blocks);
        if (!figures.has(wanted) || isForbidden(wanted)) throw new HttpError(404, 'Not a figure of this document.');
        return sendFile(req, res, wanted);
      }
      if (what === 'own' && req.method === 'POST') {
        if (jobs.active(doc.key)) throw new HttpError(409, 'This document is being narrated or made into a video. Change it when that has finished.');
        try {
          // Each replacement is kept with the file's wording it stands for.
          saveOwn(doc.key, doc.file, await readJson(req), Object.fromEntries(doc.script.utterances.map((u) => [u.id, u.written ?? u.spoken])));
        } catch (err) {
          throw isSettingError(err) ? new HttpError(400, /** @type {Error} */ (err).message) : err;
        }
        return sendJson(res, summary(await openDoc(doc.file)));
      }
      if (what === 'voice' && req.method === 'POST') {
        const body = await readJson(req);
        const job = jobs.add('voice', doc.key, doc.doc.source.title, async ({ signal, progress }) => {
          await pipeline.voice(doc, { engine: body.engine, voice: body.voice, speed: body.speed, signal, onProgress: progress });
          return summary(doc);
        }, { voice: whoSpeaks(body) });
        return sendJson(res, job);
      }
      if (what === 'render' && req.method === 'POST') {
        // With `narrate`, the narration is made first. Audio already made for the same words,
        // voice and speed is reused, so asking again costs little.
        const body = await readJson(req);
        const only = body.only === 'audio' ? 'audio' : 'render';
        const silent = only === 'render' && body.silent === true;
        const title = doc.doc.source.title + (silent ? ' — Silent draft' : '');
        const job = jobs.add(only, doc.key, title, async ({ signal, progress }) => {
          if (!silent && body.narrate) await pipeline.voice(doc, { engine: body.engine, voice: body.voice, speed: body.speed, signal, onProgress: progress });
          return only === 'audio' ? renderAudio(doc, { signal, onProgress: progress }) : render(doc, { baseUrl, signal, onProgress: progress, silent });
        }, silent ? { steps: ['frames', 'encode'] } : { voice: whoSpeaks(body) });
        return sendJson(res, job);
      }
    }
    throw new HttpError(404, 'Not found');
  }

  const server = http.createServer((req, res) => {
    route(req, res).catch((err) => {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) sendJson(res, { error: err.message }, status);
      else res.end();
    });
  });

  const port = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, '127.0.0.1', () => resolve(/** @type {import('node:net').AddressInfo} */ (server.address()).port));
  });
  baseUrl = `http://127.0.0.1:${port}`;

  return {
    url: baseUrl,
    port,
    /** Registers a document opened outside a request, as the command line does. */
    adopt: (doc) => docs.set(doc.key, doc),
    close: () => new Promise((resolve) => server.close(() => resolve(undefined)) && server.closeAllConnections()),
  };
}

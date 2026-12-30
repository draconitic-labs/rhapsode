// Builds the browser version into dist/web: node web/build.mjs
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const at = (...p) => path.join(ROOT, ...p);
const WEB = at('dist', 'web');
/** Everything but the page itself, before it is put in a folder named after what is in it. */
const OUT = at('dist', 'files');
const shim = (name) => at('web', 'shims', `${name}.js`);

/** Node's modules, and the settings on disk, stood in for by small ones. */
const browser = {
  name: 'browser',
  setup(b) {
    b.onResolve({ filter: /^node:(crypto|path)$/ }, (a) => ({ path: shim(a.path.slice(5)) }));
    b.onResolve({ filter: /^node:fs(\/promises)?$/ }, () => ({ path: shim('fs') }));
    b.onResolve({ filter: /^speech-rule-engine$/ }, () => ({ path: shim('sre') }));
    b.onResolve({ filter: /\/config\.js$/ }, (a) => (a.importer.includes(`${path.sep}src${path.sep}`) ? { path: shim('config') } : null));
  },
};

const common = { bundle: true, format: 'esm', minify: true, target: ['chrome120', 'firefox121', 'safari17'], plugins: [browser], legalComments: 'none', define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning' };
mkdirSync(OUT, { recursive: true });
rmSync(path.join(OUT, 'parts'), { recursive: true, force: true });
await build({ ...common, entryPoints: [at('web/app.js')], outdir: OUT, splitting: true, chunkNames: 'parts/[name]-[hash]' });
await build({ ...common, entryPoints: [at('web/voice.worker.js')], outfile: path.join(OUT, 'voice.worker.js'), external: ['module', 'worker_threads'] });
await build({ ...common, entryPoints: [at('player/player.js')], outfile: path.join(OUT, 'player', 'player.js') });
await build({ ...common, entryPoints: [at('player/page.js')], outfile: path.join(OUT, 'player', 'page.js'), format: 'iife' });

const copy = (from, to, filter) => cpSync(at(from), path.join(OUT, to), { recursive: true, filter });
copy('web/app.css', 'app.css');

/** The sample films: a folder each, in this order, with the first already on the stage. */
const films = JSON.parse(readFileSync(at('web/films/films.json'), 'utf8')).filter((f) => existsSync(at('web/films', f.id, 'voice.m4a')));
const minutes = ({ lengths, pauses }) => [...lengths, ...pauses].reduce((a, b) => a + b, 1.2);
const tiles = films.map((f) => {
  const s = minutes(JSON.parse(readFileSync(at('web/films', f.id, 'film.json'), 'utf8')));
  return `<button type="button" data-sample="${f.id}"><img src="./films/${f.id}/poster.webp" alt="" width="1280" height="720" loading="lazy">${f.title}<small>${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}</small></button>`;
});
const page = readFileSync(at('web/index.html'), 'utf8').replace('<!-- films -->', tiles.join('\n    '));
copy('player/player.css', 'player/player.css');
copy('player/page.css', 'player/page.css');
writeFileSync(path.join(OUT, 'player', 'stage.html'), readFileSync(at('player/index.html'), 'utf8').replace(/<!-- The user's own styles[\s\S]*?<link id="own-styles"[^>]*>\n/, ''));
copy('assets/fonts', 'fonts');
copy('themes', 'themes', (f) => !f.endsWith('preview.md'));
copy('node_modules/katex/dist/katex.min.css', 'vendor/katex/katex.min.css');
copy('node_modules/katex/dist/fonts', 'vendor/katex/fonts', (f) => statSync(f).isDirectory() || f.endsWith('.woff2'));
copy('node_modules/mermaid/dist/mermaid.min.js', 'vendor/mermaid/mermaid.min.js');
for (const l of ['base', 'en']) copy(`node_modules/speech-rule-engine/lib/mathmaps/${l}.json`, `rules/${l}.json`);
for (const f of ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']) copy(`node_modules/onnxruntime-web/dist/${f}`, `ort/${f}`);
copy('voices/kokoro', 'voice');
copy('NOTICE.md', 'NOTICE.md');
copy('licences', 'licences');
copy('node_modules/@mediabunny/aac-encoder/licenses/ffmpeg', 'licences/ffmpeg');
copy('web/films', 'films', (f) => !films.length || f === at('web/films') || films.some((x) => f.startsWith(at('web/films', x.id))));

/** Every large text file beside a compressed copy of itself, for servers that send those. */
for (const entry of readdirSync(OUT, { recursive: true })) {
  const file = path.join(OUT, String(entry));
  if (!/\.(js|mjs|css|json|wasm|svg|md|bin)$/.test(file) || statSync(file).size < 1400) continue;
  const size = statSync(file).size;
  if (existsSync(file + '.br') && statSync(file + '.br').mtimeMs > statSync(file).mtimeMs) continue;
  writeFileSync(file + '.br', brotliCompressSync(readFileSync(file), { params: { [constants.BROTLI_PARAM_QUALITY]: size > 4e6 ? 9 : 11, [constants.BROTLI_PARAM_SIZE_HINT]: size } }));
}

// A browser keeps files for hours. A new address for each version means it never mixes two.
const hash = createHash('sha256');
for (const entry of readdirSync(OUT, { recursive: true }).map(String).sort()) {
  const file = path.join(OUT, entry);
  if (!entry.endsWith('.br') && statSync(file).isFile()) hash.update(entry).update(readFileSync(file));
}
const version = `v-${hash.digest('hex').slice(0, 10)}`;
rmSync(WEB, { recursive: true, force: true });
cpSync(OUT, path.join(WEB, version), { recursive: true });
writeFileSync(path.join(WEB, 'index.html'), page.replace(/(href|src)="\.\//g, `$1="./${version}/`));
console.log(path.join(WEB, version));

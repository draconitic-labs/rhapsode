# Notices

Rhapsode includes or fetches work by others, under these licences.

| What | From | Licence |
|---|---|---|
| `src/voice/kokoro/g2p.js`, `numbers.js`, and the dictionaries `voices/kokoro/words-us.json` and `words-gb.json` | Rewritten in JavaScript from the English rules of [misaki](https://github.com/hexgrad/misaki); the dictionaries are misaki's `gold` and `silver` files, joined into one | Apache-2.0 |
| `voices/kokoro/guess.bin`, `guess.json` | The network from [g2p_en](https://github.com/Kyubyong/g2p), its weights rounded to eight bits | Apache-2.0 |
| The voice model and its voices, fetched on first use | [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M), in the [ONNX form](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) | Apache-2.0 |
| Fonts in `assets/fonts` and `themes/*/fonts` | Archivo, Instrument Serif, Source Serif 4, IBM Plex Mono, Spectral, Fraunces, Jura, Space Grotesk, Atkinson Hyperlegible Next | SIL OFL 1.1, texts beside the fonts |
| `web/films/primes` | Euclid, *Elements* IX.20, translated by Thomas L. Heath | Public domain |
| `web/films/note-g` | Ada Lovelace, Note G to Menabrea's *Sketch of the Analytical Engine*, 1843, abridged | Public domain |

The libraries installed by `npm install` keep their own licences: KaTeX, markdown-it, Mermaid, ONNX Runtime and esbuild (MIT), highlight.js (BSD-3-Clause), Speech Rule Engine and playwright-core (Apache-2.0), and Mediabunny (MPL-2.0).

The Apache License 2.0 is at <https://www.apache.org/licenses/LICENSE-2.0>, and a copy is in `licences/Apache-2.0.txt`.

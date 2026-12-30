# How Rhapsode is built

Rhapsode turns one Markdown file into a narrated video. Fixed rules turn the source into a script and a scene plan. The built-in voice runs locally. The chosen voice, settings and source assets all affect the result.

## The pipeline

```
file.md ─ingest→ Doc ─speech→ Script ─voice→ Timeline ─direct→ Plan ─render→ video
```

| Stage | Reads | Writes | Code |
|---|---|---|---|
| ingest | the Markdown file | `Doc`: the file as a flat list of blocks | `src/ingest/` |
| speech | `Doc` | `Script`: what is said, sentence by sentence, and the silences | `src/speech/` |
| voice | `Script` | `Timeline`: when each sentence starts and ends, and the narration audio | `src/voice/` |
| direct | `Doc`, `Timeline` | `Plan`: the scenes the stage shows, with their timing | `src/direct/` |
| render | `Plan`, audio | the `.mp4`, `.m4a`, `.srt`, chapter list and transcript | `src/render/`, `player/` |

Each arrow is a plain JSON value whose shape is declared in `src/types.d.ts`, and each stage's output is saved in the document's work folder, so any stage can be inspected or re-run alone. `src/pipeline.js` runs them in order.

## Seven rules the code keeps

These are the decisions the rest follows from. A change that breaks one needs a reason as good as the one given here.

1. **No model decides what is shown or said.** The file is the script. Text is read as written; mathematics is read by fixed speech rules; the layout comes from the kind of block. Reading rules and voice engines can still misinterpret notation or omit words, so the spoken script and the resulting audio can be checked independently.
2. **The narration is the clock.** The voice stage measures every sentence's audio in samples and the timeline is built from those numbers. Nothing visual is timed by guesswork. Before any narration exists, a draft timeline estimated from character counts stands in, so a file can be previewed the moment it is opened.
3. **One definition of a spoken part.** `blockParts()` in `src/speech/parts.js` splits a block into the pieces that are spoken or held. The script is built from it and so is the stage markup (`data-u` attributes in `src/direct/html.js`), which is why a sentence on screen always lights up with its own audio. A test checks this for every block of the fixture.
4. **The player draws a frame from the time alone.** `seek(t)` in `player/player.js` computes every opacity and offset from `t`. There are no CSS transitions, animations or timers on the stage. The preview scrubs by calling `seek` with the audio's time; the exporter calls it once per frame. They are the same page, so what is previewed is what is rendered.
5. **Frames that look the same are drawn once.** `signatureAt(t)` returns a string that is equal for two times exactly when their frames are identical, and `nextChange()` uses it to tell the exporter how long a picture holds. Most of a narrated document is held frames.
6. **The stage's own ground is exactly black.** It is `#000`, and the encoder converts with the HD matrix and video range, so black is stored as luma 16 and decodes to RGB 0. A test reads a rendered frame back and checks it. A theme may choose another ground; the default stays black and the test stays.
7. **A voice is a folder, and so is a theme.** `src/voice/engines.js` knows three ways to call an engine and nothing about any model; engines are described by `engine.json` files (see `docs/ENGINES.md`). `src/direct/themes.js` reads a `theme.json` and a stylesheet and knows nothing about any look (see `docs/THEMES.md`). A theme has no script, so it cannot break rule 4.

## Where things are

```
bin/rhapsode.js        the command line: make a video, open the studio, list engines, doctor
src/types.d.ts         every data shape passed between stages
src/gpu.js             the graphics card's libraries when the installed driver is newer than the loaded one
src/ffmpeg.js          ffmpeg, ffprobe and loudness
src/config.js          folders, settings and their defaults, forbidden paths, finding a browser
src/settings.js        the only writer of settings: what each may be, and one document's own choices
src/pipeline.js        open(file), voice(opened): the stages in order, with their saved results
src/ingest/            markdown.js (Markdown to blocks), rules.js (maths, wikilinks, embeds, ==marks==),
                       leave-out.js (blocks and sections the user has left out), image-size.js (a
                       figure's shape, read from its file)
src/speech/            runs.js (inline text to runs, sentence splitting), math.js (TeX to words), groups.js
                       (brackets, bars and long terms as words), units.js (kJ/mol), spoken.js (symbols,
                       abbreviations, web addresses), lexicon.js, parts.js, script.js
src/voice/             engines.js (the three engine kinds), draft.js and timeline.js (estimated and
                       voiced timing), wav.js, kokoro/ (the built-in voice: text to phonemes to sound)
src/direct/            html.js (block to stage markup), plan.js (scenes and chapters), themes.js (theme
                       folders), look.js (the theme and the user's look settings as the numbers the
                       player draws with)
src/render/            capture.js (headless browser), render.js (encode and outputs), captions.js,
                       encoders.js (the encoders, each tried before it is offered)
src/server/            server.js (routes), library.js (file list, browsing, finished videos), jobs.js
player/                the stage, composition.js (measured layouts) and engraving.js (title paths)
themes/                the themes that ship with Rhapsode, one folder each
examples/              the spring example and source SVG used in theme previews
ui/                    the studio: index.html, ui.css, ui.js, base.js, and a module each for library,
                       studio, script, score (the timeline), voices, videos, commands and lexicon
engines/               voice engines that ship with Rhapsode
voices/kokoro/         the built-in voice's pronunciation data
web/                   the browser version, its samples, and build.mjs, which writes dist/web
tools/                 stills.js and ui-shots.js: pictures of the stage and the studio, headless;
                       theme-previews.js: the picture of each theme that the studio shows; ui-check.js:
                       presses the studio's controls and reports on each; pack-words.py: makes the
                       pronunciation data in voices/kokoro from its sources
tests/                 node --test
```

Plain JavaScript modules with JSDoc types. The desktop program has no build step and uses `markdown-it`, `katex`, `speech-rule-engine`, `highlight.js`, `mermaid`, `onnxruntime-node` for the built-in voice, and `playwright-core` to drive the installed Chrome; `ffmpeg` does the encoding. The browser version is bundled with `esbuild` and adds `onnxruntime-web` and `mediabunny`, which writes the MP4.

## The stages in more detail

### Ingest

`ingestText()` parses with markdown-it and `Builder` walks the tokens into blocks: `heading`, `paragraph`, `list`, `math`, `code`, `figure`, `table`, `quote`, `rule`. Lists are flattened into items with a depth. A quote keeps child blocks, and an Obsidian callout (`> [!note] Title`) becomes a quote with a kind and a title.

Each block gets an id made from its kind and a hash of its content, with a counter for repeats. The ids are stable while the text is, which is what lets the audio cache and (later) per-block settings survive edits elsewhere in the file.

Obsidian syntax is handled in `rules.js`: `[[target|shown]]` is read as its shown text, `![[picture.svg|760]]` becomes a figure. A line that holds nothing but links to other notes ("Home · ← L02 · L04 →") is navigation and is left out. A paragraph wholly in italics that links to other notes, straight under a chapter heading ("*Deep dive: L01 to L04*"), is a cross-reference: `leave-out.js` moves it onto the heading as its `note`, to be shown on the chapter's card and not read. `reading.references` set to `read` leaves it in the narration. Figures are looked for beside the note, in three folders above it, then by name beneath the note's own folder. A figure that cannot be found is kept as a block marked `found: false` and reported as a warning. Paths in `forbiddenPaths` are never entered.

### Speech

Inline content is flattened into runs (`text`, `math`, `code`, `break`) and cut into sentences, with a list of abbreviations that do not end one. For each sentence there are two strings: `display`, which captions show, and `spoken`, which the voice receives.

- Mathematics goes through KaTeX to MathML and then Speech Rule Engine's ClearSpeak rules. Around that engine `math.js` has its own layers: it tidies the TeX, keeps a small table of fixed readings, reads chemical formulas letter by letter, rewrites notation a lecturer has set words for (partial derivatives, del, degrees, concentrations, `L[y]`), and then corrects the engine's wording ("y double prime", "t naught", "a plus b, all over c"). Add a test case to `tests/speech.test.js` whenever a reading is corrected.
- `spoken.js` names symbols in prose (arrows, ranges, Greek letters) and expands abbreviations.
- `groups.js` runs before the engine, because a listener cannot see a bracket: "the quantity p naught minus p, squared". It also marks where a long expression breathes.
- A formula's reading is worked out once and used for both the caption and the voice. The engine is the slow step, and a guide can hold fourteen thousand formulas.
- Lexicons respell words for the voice only (`docs/ENGINES.md`).

`parts.js` also holds the pauses after each kind of block and how long silent blocks (figures, code, diagrams) stay up. 

`toCheck()` in `script.js` lists the places where the file meant something to be read or shown and it could not be: an equation with no spoken reading, a figure whose file was not found, a line with nothing in it that can be said. A rule, an empty row of a table, and an equation the user has chosen to show in silence are as they were meant, and are not listed. It is worked out from the document and its script each time it is asked for and nothing is stored, so asking never makes a narration out of date. The studio counts the places beside the make buttons and goes to each in turn; the command line prints them as notes.

### Voice

The engine is chosen when a narration starts. `auto`, the default, is the engine with the highest `rank` that can run then; `passedOver()` lists any better one with the reason it could not, and the studio and the terminal both show that. A `batch` worker can be given several cards and runs once on each. No model or card is named anywhere in `src/`.

`draftTimeline()` estimates. `voiceTimeline()` asks an engine for any sentence not already in the cache, trims each file's silence, lays them end to end with the script's pauses, levels the result to -16 LUFS, and records each sentence's start and end. The timeline carries a hash of the script, so a narration is reused only while the words are unchanged.

### Direct

`buildPlan()` applies five fixed rules:

- the document's title has the stage to itself;
- each chapter heading has the stage to itself, carrying its line of cross-references if it has one, then names the column that follows;
- a figure less than 2.9 times as wide as it is high has the stage to itself, then shares it with its caption and the paragraph or list that follows (`look.figures`, which can put it in the column instead);
- a diagram has the stage to itself for as long as it is held, and nothing is read beside it;
- the default `look.composition` of `scenes` gives each idea its own shot. An equation keeps the paragraph that follows it, and a short lead can introduce a list. With `scroll` a column can hold a whole chapter.

After fonts load, `composition.js` measures short comparisons and term indexes. When there is room the content stays centered. Long blocks still scroll. A plot can supply miniature traces to the preceding list only when the bold labels and distinct legend colours match simple SVG paths one to one. The axes plate is decoded as an image. Only path geometry and validated colours are used for the new traces. The original figure is always shown.

The player adds two things to the cards from what the plan already holds: the document's card lists the chapters when there are two to twelve, and a chapter's card says where it is among them.

Chapters are the level-2 headings, or the level-1 headings when a file uses several of them. Each chapter gets a place on the colour ramp from 0 to 1, and that number is the only colour information in the plan.

### Render

The player loads the theme's stylesheet, builds every scene's DOM once, waits for fonts and images, draws mermaid diagrams, then measures where each part sits. From the measurements it works out two tracks per column: the scroll position, which brings each part to the reading line (`BAND.rest`, a fixed height on the screen) as it starts to be read, and the position of the staff, the thin line beside the current part. `seek(t)` then only reads those tracks. The eye stays in one place and the text comes to it. A table is placed once, whole, and its rows are read where they stand.

One rule in that scroll track is worth knowing. The block after a figure, equation, table or listing is usually about it (a caption, or "where m is the mass"), so the figure stays on screen while that block is read. If both fit in the fully visible part of the column, the figure sits at the top of it. If they do not, the page moves only as far as each sentence needs, and the figure's top fades under the mask, until less than its lower third would be left; from then on the text scrolls as it does anywhere else.

A display block is also held bright: an equation, figure, diagram or listing stays at full strength through the sentence after it, and only then dims (`HELD`, and `rest` on each part's state).

Three kinds of block are built while they are up, each from the time alone (`Anim` in `player.js`). A display equation is visible whole in Scenes. Its terms brighten in sequence, timed by width, and unambiguous symbols repeat their colours in the explanation. Continuous reveals one piece at a time. A diagram arrives a rank of boxes at a time, each arrow just before the box it points to. A figure is uncovered from the left. Every `Anim` has a `key(t)` that goes into `signatureAt`, rounded the way its `draw(t)` rounds, so rule 5 holds. When text ahead of the voice is shown (`look.ahead`), nothing is built, since the page is already there.

A flowchart is laid out up to four times, as written and turned a quarter, with wide boxes and with narrow ones, and the layout whose words come out largest in the room it has is kept; the way it was written wins unless another is clearly better. Its boxes take the house style, the ground as fill and the chapter's colour as outline, and `x^2` or `y_c` in a label is set as a superscript or subscript.

Before anything is measured, `fit()` makes a wide equation, table or listing fit: a table or listing first takes the free space to the right of the column, then it is set smaller, and past the size that can still be read it runs onto more lines. A listing or diagram taller than the stage is shown a page at a time while it is held.

`capture.js` opens the player in headless Chrome at stage size, and for each change takes a PNG with the frame count it stands for. Up to four pages draw at once, each taking the next twenty seconds of the video; rule 4 is what makes their pictures interchangeable. It also depends on the browser: an element given a layer of its own (`will-change`, `translate3d`) keeps text drawn at an earlier scroll position, so the same moment looks different depending on what came before. The column has no such layer, and `tests/stage.test.js` fails if it gets one. `render.js` hands ffmpeg a list of pictures with durations and the audio, and writes H.264 with chapters and a caption track inside the file.

Each image in the concat list has its own explicit frame rate. Without it FFmpeg timestamps the input images at 25 Hz before converting to the requested output rate. Finest oversamples up to 2160p, with Lanczos downsampling and BT.709 signalling. A Studio silent draft uses the open plan and skips narration and audio muxing, with a separate output marker and `render-draft.json`.

A half-hour document (4,753 words, 15 equations, 4 figures, 2 diagrams) at 1080p on an i5-12400 is about 8,700 pictures. Drawing takes a little over two minutes in four pages and encoding about two and a half. After an edit only the changed sentences are spoken again, because the rest come from the audio cache; drawing and encoding are done in full each time.

Four pages draw twice as fast as one (59.7 pictures a second against 29.9 over 300 s of the guide), and 1,248 of 1,252 pictures are the same, byte for byte, as drawn by one page. The other four differ by one level in 21 pixels of a diagram. The picture is turned into video colours once, before it is repeated for as many frames as it is held (the filter order in `render.js`), which is where the processor time went.

`pickEncoder('auto')` is H.264 on the graphics card while that card can run it, and libx264 otherwise. Against the drawn frames, over 12 s: libx264 (Standard) SSIM 0.99714 in 3.8 MB; H.264 on the card 0.99711 in 5.4 MB; HEVC on the card 0.99777 in 3.5 MB; AV1 on the card 0.99753 in 2.9 MB. All four keep black at 0,0,0. HEVC and AV1 are smaller and closer, and are not the default because not every player opens them; they are in Output.

The chapter rail costs about 830 pictures in any video, because it is 1,680 pixels wide and moves two at a time. Its ends are square because the browser does not draw a rounded end that small the same way every time, which made the same moment come out different in two pages. The rest of the pictures are the fades as each sentence comes in and the last one dims.

The film as one web page is the same stage without the photographs. `player/pack.js` runs on the stage and takes from it the plan, with the pictures and the diagrams as they were drawn, and the stylesheets, with only the fonts the film used. `src/render/page.js` writes these into one HTML file with the voice, the words and `player/page.js`, the controls. The sound element's clock drives the film. `tests/page.test.js` compares it with the stage, pixel by pixel. The browser version saves the same file.

## What can be swapped or changed

Each stage of the pipeline is a slot, and the studio shows what fits each one. Nothing here adds a second source of truth: a choice is one key in `config.json` (written only by `src/settings.js`, which knows what each key may be) or one entry in the document's own file, and every stage reads it from there.

| Slot | What the user chooses | Where it lives | Where it takes effect |
|---|---|---|---|
| Source | Library folders; any folder by browsing; one file or many | `libraryRoots` | `server/library.js` |
| Reading | Equations and tables read or shown in silence; tables, code, figures, quotes left out; a chapter's cross-references on its card or read aloud; pauses; time on silent blocks; sections left out of every video | `reading` | `ingest/leave-out.js`, `speech/parts.js`, `speech/script.js` |
| This document | Chapters or single blocks left out; other words for one sentence | `documents/<key>.json` | `pipeline.js` `open()` |
| Voice | Engine, voice, pace; engines added, copied, changed, removed; one card or every card, the memory needed, the rank; pronunciations | `engine`, `voice`, `speed`, `engines/`, `lexicon.tsv` | `voice/engines.js`, `speech/lexicon.js` |
| Look | Theme; colour ramp, text size, typeface, text ahead of the voice and after it, chapter cards, large figures, rail, running head, the line under the title; `stage.css` for anything else | `look`, `themes/` | `direct/themes.js` and `direct/look.js` to `plan.look`, drawn by `player.js` |
| Output | Video or audio only; picture size; frame rate; encoder; quality; loudness; which files are written; the folder | `output`, `stage.fps`, `outputDir` | `render/render.js`, `render/encoders.js` |

How the seven rules are kept:

- **Leaving out happens to the document, before anything is derived from it.** `leaveOut()` removes blocks from the `Doc`; the script and the plan are then built from the same shortened document, so rule 3 holds without either knowing that something was removed.
- **The reading choices go to all three users of `blockParts()` as the same object.** `buildScript`, `buildPlan` and `blockHtml` each pass `reading` on, so an equation shown in silence is one held part in the script, in the plan and in the markup.
- **A reworded sentence changes what is sent to the voice and nothing else.** The utterance keeps the file's wording as `written`; the stage and the captions still show the file. The replacement is stored with the wording it replaced and is used only while the file still says that there, so an edit to the file can never put old words on a different sentence.
- **The look is part of the plan.** `resolveLook()` turns the settings into numbers (`plan.look`), so the preview and the exporter draw the same thing and a plan can be drawn without the settings file. `signatureAt` already covers it, because the look changes only values that `seek` rounds the same way as before. The plan names the theme and carries its ramp as numbers, and the player loads that theme's stylesheet before it builds or measures anything.
- **The stage is always laid out at 1920 × 1080.** Other picture sizes are photographed at a different scale (`clip.scale` in `capture.js`), so text is drawn again at the new size and nothing in the layout depends on the output.
- **An encoder is offered only after it has encoded something.** `tryEncoders()` runs each one on a fifth of a second of black with the arguments a render would use. `pickEncoder()` uses that answer to make `auto` the card's when it works.

## The look of the stage

The stage's own look is the Nocturne theme. Its values are the tokens at the top of `player/player.css`; the `MOTION` and `BAND` constants at the top of `player/player.js` hold the timing and the reading line, which are the same in every theme. What the user may change is in `src/direct/look.js`, and what a theme may change is in `docs/THEMES.md`. Three more themes ship in `themes/`: Folio (a printed page), Drafting (a blueprint) and Marquee (poster titles and blocks of colour).

- 1920 × 1080, true black, one ink colour (`#f3efe7`) at three strengths.
- Source Serif 4 at 44 px for reading, Instrument Serif for title cards, Archivo for small labels, IBM Plex Mono for code.
- A sentence is hidden until it is spoken, bright while it is, and dimmed afterwards to a strength that can still be read, because the voice often goes on about the line before. Equations, code and figures dim less than text, and a bold term stays a step above the text around it.
- Colour is used for one thing, position in the document: `oklch(0.84 0.105 h)` with the hue running from 222 (blue) through violet and rose to 78 (amber). It appears on the staff, on emphasised words while they are spoken, on list numbers, headings, and the chapter rail along the bottom. The other ramps in `look.js` (Tide, Ember, Orchid, and Ink, which has no colour) change the hues and nothing about where colour is used.
- Figures drawn in dark ink for a white page are detected and inverted, keeping their hues.

The studio (`ui/`) has the same black and the same ink. Colour has two jobs there, and they never take the same shape. The ramp means position in the document, as on the stage, and is drawn only where the document is drawn as time: the timeline, the script's margin and the progress of a job. One accent, a light jade whose hue the default ramp does not use, marks the current place, what is chosen, the focus ring and the one filled button, and no words are set in it. A warning always has words beside it. Controls are Archivo, what is read aloud is Source Serif 4, and there are no shadows, cards or gradients apart from the ramp. The page is exactly black; the columns of tools beside the work, what opens over the page, and anything that takes input are three steps of near-black above it, so what can be typed in or pressed stands off the page. That system (the surfaces, the inks with their measured contrast, the accent, seven type sizes, three weights, spacing in steps of four) is written out at the top of `ui/ui.css`, and every colour, face and size below it is a token. The timeline's canvas reads the same tokens (`tokens()` in `ui/score.js`).

It has four views, and the box opened with Ctrl K finds any file, chapter or action from all of them.

- **Library**: recent files, the user's folders, browsing the disk, sorting, and choosing many files to make at once with a voice for the batch.
- **Studio**: one document. The script is the outline and the editor together: each sentence can be heard, reworded or left out where it stands, and what has been left out stays in its place with a way back. Beside it are the preview (the player page itself, so what is seen is what will be rendered) and the settings in four tabs: Voice, for this document, and Reading, Look and Output, for every video. Along the bottom is the timeline: a band for each chapter, a column for each sentence whose height says what kind of block it is, and a line underneath for what the chosen voice has already spoken. It zooms to a map.
- **Videos**: the queue, which can be reordered, retried and cleared, and everything finished.
- **Voices**: each graphics card, Automatic, comparing voices, and each engine with its settings.

## The server

`rhapsode app` and `rhapsode serve` start `src/server/server.js` on 127.0.0.1. It refuses any request whose `Host` is not its own address and any write whose `Origin` is another site, and it serves files from disk in only two cases: Rhapsode's own folders, and the figures of a document that is open. Routes are listed at the top of the file.

Narrating and rendering are jobs in a queue that runs one at a time (`jobs.js`), reported to the studio as server-sent events. Closing the studio's window ends the program and whatever it is making, so while a job is waiting or running the page asks the browser to confirm first (`ui/base.js`). One at a time is deliberate: a voice model and a renderer compete for the same memory and the same card.

## In the browser

The browser version is the same pipeline with other parts at its two ends. `web/build.mjs` bundles `src/ingest`, `src/speech` and `src/direct` unchanged, with small stand-ins in `web/shims/` for the parts of Node they import.

- **Files** (`web/files.js`). A dropped file, folder or address becomes the text and a table of its pictures.
- **Voice** (`web/narrator.js`, `web/voice.worker.js`). The built-in voice runs in a worker. Sentences are spoken in order and a little ahead of the playhead; the estimated timing gives way to the measured one as each arrives. The model is kept in the browser's cache after the first time.
- **Stage** (`web/stage.js`). The player page in a frame, given a plan. It is the page the desktop exporter photographs, so rule 4 holds here too.
- **Saving** (`web/save.js`). The stage is drawn into a canvas with the browser's `drawElementImage`, one frame per change, and WebCodecs encodes it. A browser without either can still play the film and save it as a web page, with its sound and its captions.

## Folders outside the repository

| Folder | Holds |
|---|---|
| `~/.config/rhapsode/config.json` | Settings, all optional: `outputDir`, `libraryRoots`, `skipDirs`, `forbiddenPaths`, `engine`, `voice`, `speed`, `browser`, and the groups `stage`, `reading`, `look`, `output`. The studio writes the ones it shows; `skipDirs`, `forbiddenPaths` and `browser` are changed by hand |
| `~/.config/rhapsode/documents/<key>.json` | One document's own choices: chapters and blocks left out, sentences reworded |
| `~/.config/rhapsode/recent.json` | Files opened lately |
| `~/.config/rhapsode/themes/` | Your themes, one folder each |
| `~/.config/rhapsode/stage.css` | Optional. Loaded by the stage after the theme's styles |
| `~/.config/rhapsode/engines/` | Your voice engines |
| `~/.config/rhapsode/lexicon.tsv` | Pronunciations for every voice |
| `~/.config/rhapsode/window/` | The studio window's browser profile |
| `~/.local/share/rhapsode/kokoro/` | The built-in voice's model, fetched the first time |
| `~/.cache/rhapsode/audio/<engine>/` | One WAV per sentence ever narrated |
| `~/.cache/rhapsode/gpu-libs/` | Links to the driver libraries `gpu.js` found |
| `~/.cache/rhapsode/docs/<key>/` | Per document: `doc.json`, `script.json`, `timeline.json`, `plan.json`, `narration.wav`, `render.json` |
| `~/Videos/Rhapsode/<Title>/` | Finished files, and `.rhapsode-source`, the key of the document they were made from. A document's `render.json` describes only its latest video, so the Videos view finds the source of an earlier one by that mark, or, for a folder made before folders were marked, by the one document whose latest video went to a folder of the same name |

Everything under `~/.cache/rhapsode` can be removed at any time; it is rebuilt on demand. `RHAPSODE_CONFIG` and `RHAPSODE_CACHE` move the first two trees, which is how the tests keep away from the user's settings and videos.

## Adding things

**A kind of block.** Four places, in this order: its shape in `types.d.ts`; `Builder` in `ingest/markdown.js`; `blockParts()` in `speech/parts.js` (what is said, or how long it is held); `blockHtml()` in `direct/html.js` with its style in `player.css`. The test "every spoken part has its place in the stage markup" will fail until the last two agree.

**A kind of scene.** Its shape in `types.d.ts`; when to make one in `direct/plan.js`; then four functions in `player.js`: `build` (its DOM), `measure` (anything read from layout), `seek` (draw it at `t`) and `signatureAt` (everything `seek` uses, rounded the same way), and an `Anim` with its `key` for anything in it that is built over time. If `signatureAt` leaves something out, the exporter will hold a frame that should have changed, so check a new scene with `tools/stills.js` at close times and with a render.

**A voice.** A folder and an `engine.json`. No code. The Voices view writes that file from a form.

**A theme.** A folder with a `theme.json` and a `theme.css`. No code. `docs/THEMES.md` lists the tokens a theme sets and the properties the player writes from the time.

**A setting.** Its default in `config.js`; what it may be in `settings.js` (`CHOICES`, `RANGES` or `SWITCHES`); the stage that reads it; and a control in `ui/index.html` with `data-setting="group.name"`, which is all the studio needs to show and save it.

**Another window.** The studio is a local web page shown in a Chrome app window. Nothing in `ui/` or `src/server/` depends on that, so a Tauri or Electron shell can load the same address.

## Choices that were weighed

- **A browser draws the frames.** Markdown with mathematics, tables, code and figures is what browsers lay out best, and KaTeX and mermaid already target them. The alternative, a custom renderer, means writing layout for every block kind by hand. The cost is capture speed, which hold-aware capture makes acceptable.
- **Pictures and a duration list, not a piped video stream.** It lets held frames cost nothing and makes a stopped render easy to reason about. A long document with constant motion would favour a pipe; nothing draws constant motion yet.
- **Sentences are the unit.** They are what every engine can time without help. Word-level highlighting needs a forced aligner and is not built.
- **No framework in the studio.** One page, four views, about 2,700 lines of script.

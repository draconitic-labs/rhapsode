# Voice engines

Rhapsode asks an *engine* to turn each sentence into a sound file, measures the files, and builds the video's timing from those measurements. An engine is a folder with one file in it, `engine.json`. Adding a folder adds a voice; nothing else in Rhapsode changes.

Engines are read from two places. One in your own folder replaces a built-in one with the same folder name.

| Folder | Holds |
|---|---|
| `~/.config/rhapsode/engines/<id>/` | Your engines |
| `<repository>/engines/<id>/` | The ones that come with Rhapsode: `kokoro`, the built-in voice, `piper`, and an example for speech servers |

Check what Rhapsode sees with `rhapsode engines`, or in the studio's Voices view.

## Automatic, and why nothing has to change for a new model

The engine a document starts with is `auto`. Each time something is narrated, `auto` is the engine with the highest `rank` that can run at that moment, so a better model is taken up by giving its folder a higher rank, and a model whose card is busy, missing or too small is passed over for the next. The studio says which engine that is, in Voices and beside each document, and lists any better one that could not run with the reason. A lesser voice is never used without being named.

An engine without a rank is never chosen by itself, only when it is named. A speech server counts once it has a rank and is answering.

The ranks that come with Rhapsode:

| Engine | Rank | Runs on | Needs |
|---|---|---|---|
| Kokoro 82M | 2 | processor | nothing; the model, 92 MB, is fetched the first time |
| Piper | 1 | processor | the `piper` program, and voices in `~/.local/share/piper/voices/` |

Kokoro is the more natural of the two and Piper several times faster, which suits a draft of a long document.

## From the studio

The Voices view does everything this page describes without a text editor.

- **Hear it** speaks any text with the engine, a voice and a pace, and says how long the speech is and how long it took to make.
- **Use for new videos** makes that engine, voice and pace the ones a document starts with.
- **Add an engine** offers the three kinds below as forms and writes `~/.config/rhapsode/engines/<name>/engine.json`. A mistake that would stop the engine working is named when you save.
- An engine that comes with Rhapsode is shown as it is. **Make my own copy to change it** copies its folder to yours, where the copy takes its place.
- **Automatic** shows the order engines are tried in, and which can run.
- **Compare voices** speaks the same words in up to three voices.
- **Graphics cards**, at the top, shows each card's memory and how busy it is. Memory is never added across cards, because a model has to fit on one.
- **Graphics card**, in an engine's settings, lists the cards the driver reports and writes the chosen one by its UUID, so the choice survives a change in the order of the cards. A worker can be given every card.
- **Remove this engine** asks once more and then moves the folder to the wastebasket.
- A speech server is shown as ready only while something answers at its address. After starting the server, press **Check again**.

## What Rhapsode asks of an engine

For each sentence: the text, a voice id, a speed, and the path where a WAV file must appear. That is the whole contract.

- Any sample rate works, but every file of one narration must use the same one. Mono or stereo; stereo is mixed down.
- 16-bit, 24-bit, 32-bit integer and 32-bit or 64-bit float WAV are read.
- Silence at the start and end of each file is trimmed. Rhapsode adds its own pauses, so the engine does not need to.
- The finished narration is levelled to -16 LUFS and written at 48 kHz mono.

Each sentence's audio is kept in `~/.cache/rhapsode/audio/<engine>/`, named by a hash of the engine, voice, speed, options and text. Narrating a document again after changing one paragraph only speaks the changed sentences, and a narration that was stopped picks up where it left off.

## The three kinds

### `command`: a program run once per sentence

The simplest kind, and the right one for fast engines. Three run at a time unless `parallel` says otherwise.

```json
{
  "name": "Piper",
  "kind": "command",
  "command": ["piper", "--model", "{voice.path}", "--length-scale", "{inverseSpeed}", "--output_file", "{out}"],
  "input": "stdin",
  "voicesFrom": { "glob": "~/.local/share/piper/voices/*.onnx" },
  "defaultVoice": "en_GB-cori-high",
  "requires": ["piper"]
}
```

`"input": "stdin"` writes the text to the program's standard input. With `"input": "arg"`, put `{text}` in the command where the text belongs.

### `batch`: a worker that takes the whole job

For models that take a while to load. Rhapsode writes one `job.json`, starts the worker once, and the worker keeps the model in memory while it works through the list.

```json
{
  "name": "My model",
  "kind": "batch",
  "command": ["~/models/mine/.venv/bin/python", "{engineDir}/worker.py", "{job}"],
  "voices": [{ "id": "anna", "name": "Anna" }],
  "check": ["nvidia-smi"],
  "options": { "device": "cuda:0" }
}
```

`job.json` looks like this:

```json
{
  "voice": { "id": "anna" },
  "speed": 1.0,
  "options": { "device": "cuda:0" },
  "items": [{ "key": "9f2c…", "text": "The sentence to speak.", "out": "/abs/path/9f2c….wav" }]
}
```

The worker writes each file, then prints one line of JSON to standard output: `{"done": "<key>"}`. That line is how Rhapsode counts progress. Write to a temporary name and rename when the file is complete, so a stopped job never leaves half a file under the final name. `engines/kokoro/engine.mjs` is a complete worker in about 50 lines. The same thing in Python:

```python
import json, os, sys
job = json.load(open(sys.argv[1]))
model = load(job["options"]["device"])
for item in job["items"]:
    if not os.path.exists(item["out"]):
        part = item["out"] + ".part.wav"
        model.speak(item["text"], job["voice"]["id"], job["speed"], part)
        os.replace(part, item["out"])
    print(json.dumps({"done": item["key"]}), flush=True)
```

### `http-openai`: a speech server

Any server that answers `POST /v1/audio/speech` in the OpenAI form. Most current open speech models ship with one, so this is the usual way to add a new model: start its server, point an engine at it.

```json
{
  "name": "Kokoro",
  "kind": "http-openai",
  "baseUrl": "http://127.0.0.1:8880",
  "model": "kokoro",
  "voices": [{ "id": "af_heart", "name": "Heart" }, { "id": "bf_emma", "name": "Emma" }],
  "defaultVoice": "af_heart"
}
```

Rhapsode sends `{ "model", "input", "voice", "response_format": "wav", "speed" }` plus anything in `options`, and expects WAV bytes back. `voice` is left out when the engine lists none. Requests go one at a time unless `parallel` says otherwise; a server that batches, such as vLLM, is quicker with several.

Servers differ in what they accept beyond those fields. Two differences matter:

- Some refuse a `speed` other than 1. If narration fails with a message about speed, leave the Pace slider at 1.00 for that engine.
- Voice cloning has no common field (`ref_audio` with `ref_text`, `references`, `voice_ref` are all in use). Put the server's own field in `options`, for example `"options": { "references": [{ "audio_path": "/path/to/sample.wav", "text": "What the sample says." }] }`.

## Fields of `engine.json`

| Field | Meaning |
|---|---|
| `name` | Shown in the studio. |
| `description` | One line shown in the engine list. |
| `kind` | `command`, `batch` or `http-openai`. |
| `voices` | A fixed list: `[{ "id": "...", "name": "..." }]`. |
| `voicesFrom.glob` | Finds voices as files instead, such as `~/voices/*.onnx`. The part matched by `*` is the voice id, and `{voice.path}` is the file. |
| `defaultVoice` | Chosen when none is asked for. |
| `rank` | How good it sounds, for `auto`: the highest that can run is used. Absent or 0 is never used by `auto`. |
| `memoryMiB` | Graphics memory the model needs. When no card it may use has this much, it is shown as not ready with the numbers. |
| `cards` | `batch` kind: the cards that share one job, as a list of UUIDs, or `"all"`. |
| `pace` | `"atempo"` for an engine with no native rate control. Rhapsode adjusts its normal-speed recording with ffmpeg and keeps the pitch. |
| `parallel` | `command` and `http-openai` kinds: sentences spoken at once. |
| `command` | The program and its arguments, as a list. |
| `cwd` | Folder to run the program in. |
| `input` | `command` kind: `stdin` or `arg`. |
| `env` | Extra environment for the program. `{"CUDA_VISIBLE_DEVICES": "GPU-…"}` pins an engine to one graphics card. |
| `requires` | Programs or files that must exist. A name without a slash is looked up on `PATH`. |
| `check` | A command that exits 0 when the engine can run right now, for example `["nvidia-smi"]`. Its first line of output is shown as the reason when it fails. |
| `lexicon` | A pronunciation file in the engine's folder (see below). |
| `baseUrl`, `model`, `headers` | `http-openai` kind. |
| `options` | Passed through: into `job.json` for a worker, into the request for a server, and available as `{options.name}` in a command. Changing an option makes new audio, because options are part of the cache key. |

Placeholders in `command`, `cwd`, `env` and `check`: `{text}`, `{out}`, `{speed}`, `{inverseSpeed}` (1 ÷ speed, for engines that take a length scale), `{voice.id}`, `{voice.path}`, `{engineDir}`, `{job}`, `{options.<name>}`. A leading `~` is your home folder.

## Pronunciation

Two tab-separated files fix how words are said. Both are applied to the text just before it is sent, and never change what is shown on screen or in captions.

- `~/.config/rhapsode/lexicon.tsv` applies to every engine.
- The engine's own `lexicon` file applies to that engine, for the words that particular voice gets wrong.

```
# word<TAB>respelling
Euler	Oiler
Wronskian	Ronskian
# /pattern/<TAB>replacement, for rules
/(\w)-(\w)/	$1 $2
```

A plain word matches whole words only. It ignores case unless the word you wrote has a capital in it.

The built-in voice reads names and terms from its own dictionary (`TRADE` in `src/voice/kokoro/g2p.js`), then the misaki dictionaries, and guesses the rest from the spelling.

`rhapsode script <file.md>` prints the reading before the selected engine’s pronunciation substitutions, with markers for silent blocks. Read that first when a narration sounds wrong: the problem is usually visible in the text.

## Servers for current models

From each project's own documentation, December 2026. Memory figures are the vendors' own.

| Model | Start its server | Engine settings |
|---|---|---|
| Kokoro 82M (Apache-2.0; runs on the processor) | Kokoro-FastAPI, which listens on port 8880 | `"model": "kokoro"`, voices such as `af_heart`, `bf_emma`; two voices can be mixed as `af_bella+af_sky` |
| Qwen3-TTS 0.6B and 1.7B (Apache-2.0) | `vllm serve <model> --omni` (vLLM-Omni); its recipe for a 16 GB card reports roughly 8.5 GiB in use for the 0.6B model | `"model"` as served; the default voice is `vivian` |
| VoxCPM2 (Apache-2.0; about 8 GB by its card) | `vllm serve <model> --omni` | cloning fields go in `options` |
| Voxtral TTS (16 GB or more by its card) | `vllm serve mistralai/Voxtral-4B-TTS-2603 --omni` | preset voices such as `casual_male`; no cloning |
| ZONOS3-Mini (Apache-2.0) | its own server, same API | `"references": [{ "audio_path": … }]` in `options` to clone |
| Higgs TTS 3 (non-commercial) | `sgl-omni serve --model-path bosonai/higgs-tts-3-4b --port 8000` | `"baseUrl": "http://127.0.0.1:8000"` |

One server that does **not** fit as it stands: Breeze TTS 2 uses the same path but takes multipart form fields, not JSON. It needs a small `command` or `batch` wrapper.

## Two graphics cards

Nothing in Rhapsode assumes one card or names a model. When a second card is fitted it appears in Voices by itself, and there are three ways to use the pair.

- **One model on both, sharing a narration.** Set the worker's graphics card to every card (`"cards": "all"`). Each card runs its own copy; one works from the first sentence and the other from the last, and they stop where they meet. Both must hold the model, so this suits one that fits the smaller card.
- **A larger model on the larger card.** Pin it by UUID and say what it needs:

  ```json
  { "cards": ["GPU-<uuid of the 16 GB card>"], "memoryMiB": 12000, "rank": 4 }
  ```

  Automatic then uses it whenever that card is there, and falls back to the ranks below when it is not. Nothing is added up across cards: a model that needs 12 GB is refused by an 8 GB card and a 16 GB card is enough.
- **A server on one card and everything else on the other.** Start the server with `CUDA_VISIBLE_DEVICES` set to its card, add it as a speech server, and give it a rank.

Rhapsode's own jobs run one at a time, so a narration and a render never compete.

`nvidia-smi --query-gpu=uuid,name,memory.total --format=csv` prints the UUIDs. The order of the cards can change when one is added, so write the UUID and not a number.

## Voices made from a recording

For a model that copies a voice, keep the recordings in one folder and point `voicesFrom.glob` at it, for example `~/.config/rhapsode/voices/*.wav`. The worker finds the chosen file in `job["voice"]["path"]`. Use recordings of people who have agreed to it.

## Checking a new engine

1. `rhapsode engines` shows it as ready, with its voices.
2. `rhapsode tests/fixtures/sample.md --engine <id> --out ~/.cache/rhapsode/try` narrates and renders an 80-second test file that includes an equation, a list, a table and code.
3. Listen for three things: clipped first or last syllables (the engine is trimming too hard itself), mixed sample rates (Rhapsode stops with a message), and symbols read aloud (fix in a lexicon).

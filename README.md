# Rhapsode

Rhapsode turns a Markdown file into a narrated film. It reads the text aloud and draws each sentence as it is spoken. Equations are read out in words, and tables, code, pictures and Mermaid diagrams each get their own scene.

![Four films, each in one of the four looks](docs/looks.webp)

**In a browser:** [draconitic.com/rhapsode](https://draconitic.com/rhapsode). Drop in a file, watch it, and save it as an MP4 or as one web page. The file stays on your computer.

**On your computer:** you need [Node](https://nodejs.org) 22 or newer, `ffmpeg`, and Chrome, Chromium or Edge. Every change is tested on Linux, macOS and Windows.

```
npm install -g --allow-remote=root https://github.com/draconitic-labs/rhapsode/releases/latest/download/rhapsode.tgz
rhapsode notes.md
```

Use that address: the package named `rhapsode` on npm is an unrelated program. The first run also fetches the voice, 92 MB. The film appears in `~/Videos/Rhapsode/`, in a folder with its title:

| File | What it is |
|---|---|
| `<Title>.mp4` | 1920 × 1080, with narration, chapters and a caption track |
| `<Title>.html` | The same film as one web page, with captions, speeds and the words underneath |
| `<Title>.m4a` | The narration alone, with chapters |
| `<Title>.srt` | Captions |
| `<Title>-chapters.txt` | `0:00 Title` lines for a video description |
| `<Title>.txt` | The narration as text |

Everything it can do:

```
rhapsode notes.md                narrate and draw a file
rhapsode notes.md --theme folio  in another look
rhapsode notes.md --page         the web page alone, in seconds
rhapsode notes.md --audio        the narration alone
rhapsode notes.md --silent       the picture alone, with estimated timing
rhapsode script notes.md         print what would be said
rhapsode app                     open the studio
rhapsode engines                 list the voices and whether each can run
rhapsode doctor                  check ffmpeg, the browser and the voices
```

## What it reads

Headings, paragraphs, lists, tables, block quotes and Obsidian callouts, fenced code, `$inline$` and `$$display$$` mathematics, images, `![[embedded figures]]`, `[[wikilinks]]`, `==highlights==`, and Mermaid diagrams. The first level-1 heading is the title and level-2 headings start chapters.

The words are always the file's own. Fixed rules decide how an equation is read and what each scene shows, so the same file makes the same film. When a formula or an abbreviation is read wrongly, `rhapsode script` shows it before any sound is made.

## The film as a web page

The `.html` file has the player, the fonts, the pictures and the voice inside it, and asks the network for nothing. Open it from a disk, send it to someone, or put it on any web server or course site and show it in a page:

```html
<iframe src="film.html" width="960" height="592" allow="fullscreen"></iframe>
```

In Moodle, add it to a course as a File and it plays in the page. A two-minute film is about 2 MB. Where scripts don't run, as in some previews of an attachment, the voice and the words are still there.

## The studio

`rhapsode app` opens a window where you can hear any sentence, reword it for the voice only, leave parts out, change the look, and queue several files. Changing one paragraph has only that paragraph spoken again.

Space plays and pauses, the arrow keys move five seconds, and Ctrl K finds any file, chapter or action.

## Looks

Four come with it: **Nocturne** (black, with engraved titles), **Folio** (dark ink on warm paper), **Drafting** (a blueprint) and **Marquee** (poster titles). A new one is a folder with a stylesheet: see [docs/THEMES.md](docs/THEMES.md).

## Voices

The built-in voice is Kokoro, in American and British English, and runs on the processor. Any other voice, whether a command-line program, a worker or a speech server, is added as a folder with one JSON file: see [docs/ENGINES.md](docs/ENGINES.md).

## The browser version

`npm run web` builds it into `dist/web`, a folder of static files for any web server. To speak on several processor cores, serve it with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. Saving the MP4 needs Chrome or Edge 157 or newer. Firefox and Safari play films and save everything else.

## Working on it

```
git clone https://github.com/draconitic-labs/rhapsode
cd rhapsode
npm install
node bin/rhapsode.js examples/spring.md
```

`npm test` runs the tests. [ARCHITECTURE.md](ARCHITECTURE.md) explains how it is built and why.

Rhapsode is under the [MIT licence](LICENSE). The pronunciation data, fonts and libraries it uses are listed in [NOTICE.md](NOTICE.md).

A rhapsode was the reciter of written verse in ancient Greece, who performed holding a staff. The thin line beside the sentence being read is that staff.

# Themes

A theme is the art direction of a video: its ground, its ink, its typefaces, how a title card is laid out, what marks the sentence being read. It is a folder with two files in it, `theme.json` and `theme.css`. Adding a folder adds a theme; nothing else in Rhapsode changes. It works the way a voice engine does (`docs/ENGINES.md`), and for the same reason: the part people will want to replace should be replaceable without reading the program.

A theme changes how the video looks. It cannot change what is said, when anything happens, or which blocks get the stage to themselves: the narration is the clock and the plan is the same in every theme, so the same file in four themes is four videos of exactly the same length with the same captions.

Themes are read from two places. One in your own folder replaces a built-in one with the same folder name.

| Folder | Holds |
|---|---|
| `~/.config/rhapsode/themes/<id>/` | Your themes |
| `<repository>/themes/<id>/` | The ones that come with Rhapsode |

A folder's name is the theme's id: lower-case letters, digits and hyphens, at most 40 characters.

## The four that come with Rhapsode

| Theme | Ground | Faces | The sentence being read | Chapter colours |
|---|---|---|---|---|
| **Nocturne** | exactly black | Source Serif, Instrument Serif on the cards | a thin rule beside it, the staff | blue through rose to amber, light |
| **Folio** | warm paper | Spectral, Fraunces on centred title pages | the same rule, in deep ink | brick through green to navy, deep enough to print |
| **Drafting** | blueprint blue over a fine grid | Space Grotesk, Jura for titles and labels | the rule, with the progress line drawn as a dimension line | pale yellow through green to cyan |
| **Marquee** | near black | Atkinson Next, condensed Archivo capitals for titles | a band of the chapter's colour behind it | the whole wheel, strong; a chapter card is a block of its colour |

Nocturne is the stage's own look and the default. `tests/render.test.js` keeps its ground at 0,0,0 through the encoder.

## Layout

The default **Scenes** layout adds `.directed` to the stage. Style `.fixed` for a centered composition, `.indexed` for paragraphs with a term index, `.comparison` for short lists and `.illustrated` for lists that have borrowed labeled curves from a following plot. The Nocturne title illustration uses the document and chapter titles as a seed and runs on the player clock. Other themes retain their own cards. **Continuous** selects `look.composition = "scroll"` and uses the original reading column.

## Choosing one

- In the studio: **Look**, at the top. Each theme is shown as a frame drawn in it. The choice applies to every video from then on, and the preview follows at once.
- From the terminal: `rhapsode notes.md --theme folio`, for that one video, whatever the studio's choice is.
- In `~/.config/rhapsode/config.json`: `"look": { "theme": "folio" }`.

The typeface and the colours start as the theme's own. **Typeface** in Look can still ask for the serif or the sans by name, and **Colour** for another range of hues; the theme goes on deciding how light and how strong those hues are drawn, since it knows what ground they have to be read against.

If the chosen theme cannot be read (its folder is gone, its JSON is broken, its stylesheet is missing), the video is drawn in Nocturne and the reason is given: under the pictures in Look, and as a note from `rhapsode`. A folder that is not a usable theme is listed there too, with why.

## Making one

1. Copy `themes/nocturne/` to `~/.config/rhapsode/themes/<your-name>/`. The studio's **Add themes** button opens that folder.
2. In `theme.json`, give it a name and a line about it.
3. In `theme.css`, write what differs from the stage's own look.
4. Look at it: `node tools/stills.js notes.md <out-dir> every=10 <your-name>` writes a still every ten seconds, without making a video.
5. Give it a picture for the studio: `node tools/theme-previews.js <your-name>` draws one frame of `examples/spring.md` in the theme and writes `preview.jpg` into its folder.

### `theme.json`

```json
{
  "name": "Folio",
  "tagline": "A printed page: warm paper, dark ink, a centred title page",
  "description": "A book read aloud. Spectral for the text and Fraunces on the title pages…",
  "author": "Rhapsode",
  "ramp": { "from": 25, "span": 215, "chroma": 0.13, "light": 0.47 }
}
```

| Field | What it is |
|---|---|
| `name` | Shown under the picture. The folder's name when left out. |
| `tagline` | One line, shown under the pictures when the theme is the one in use. |
| `description` | A few sentences, shown when the pointer rests on the picture. |
| `author` | Whoever made it. |
| `ramp` | The theme's chapter colours, in OKLCH: `from` is the first chapter's hue in degrees, `span` the angle swept to the last chapter (negative to go the other way), `chroma` how strong, `light` how light, from 0 to 1. On a dark ground `light` is about 0.8 to 0.9; on a light one about 0.4 to 0.5, so the colour can carry text. |
| `style`, `preview` | Other names for `theme.css` and `preview.jpg`, if wanted. |

Everything but the stylesheet is optional. Without a `ramp` the theme takes Nocturne's.

### `theme.css`

The player loads three stylesheets in this order, so each can undo the one before:

1. `player/player.css`, the stage's own look;
2. the theme's `theme.css`;
3. `~/.config/rhapsode/stage.css`, your own adjustments, which then apply over whichever theme is in use.

Most of a theme is a `:root` block that changes tokens. The whole list is the first block of `player/player.css`; these are the ones a theme usually sets.

| Token | What it is |
|---|---|
| `--ground`, `--ink`, `--ink-2`, `--ink-3`, `--hair` | The page; text; supporting text; the faintest text; hairlines |
| `--serif`, `--sans`, `--display`, `--mono` | The four faces. `--display` is for title cards. |
| `--read` | The reading face: `var(--serif)` or `var(--sans)`. The user's Typeface choice overrides it. |
| `--label` | Small words: the running head, lines on a card, headings in the column, table heads, diagrams |
| `--col-left`, `--col-width` | Where the reading column starts and how wide it is, on a 1920 by 1080 stage |
| `--read-size`, `--leading` | Size and line height of what is read. The user's Text size multiplies the size. |
| `--strong-weight`, `--strong-lift` | Weight of a bold term, and how far it stays above read text around it (0 dims with it, 1 keeps twice its strength) |
| `--dark-ink-filter` | Applied to a figure drawn in dark ink for a white page. A light theme sets `none`. |
| `--plate` | A ground behind figures, when they need one |
| `--code-value`, `--code-name`, `--code-well` | Strings and numbers in code; names; the well behind inline code |
| `--node-fill`, `--node-line`, `--node-line-width`, `--edge`, `--edge-width` | Diagram boxes and arrows. Unset, a box is filled with the ground and outlined in the chapter's colour. |

Under the tokens, a theme may restyle anything. The parts of the stage, by selector:

| Selector | What it is |
|---|---|
| `#stage` | The whole 1920 by 1080 picture. A texture or a border goes here. |
| `.head`, `#rail`, `#rail .seg` | The running head; the progress line and its one segment per chapter |
| `.scene.title` | A title card: `.frame` holds `.staff`, `h1`, `.numeral`, `.kicker`; a chapter's card (`.scene.title.chapter`) also has `.where` (its place among the chapters) and `.note`; the document's has `.parts` (the list of chapters) |
| `.scene.column .flow` | The reading column, with its `.staff` |
| `.b-heading`, `.b-paragraph`, `.b-list`, `.b-quote`, `.b-table`, `.b-math`, `.b-code`, `.b-figure`, `.b-drawn` | The blocks. `.b-drawn` is a diagram once drawn. A figure says which ink it was drawn in: `.ink-dark` or `.ink-light`. |
| `.scene.figure .pin` | A figure or diagram with the stage to itself |
| `span.u`, `strong` | A sentence; a bold term |

### Colour

The chapter's colour is `var(--hue)`, and `var(--hue-soft)` is the same at a fifth of its strength. They exist on the elements that know which chapter they belong to: `#stage`, every `.scene`, `#rail .seg`, `.where i` and `.parts li`. A token that mixes the chapter's colour in must therefore be set on `.scene`, not on `:root`, where there is no chapter yet:

```css
.scene { --node-fill: color-mix(in oklab, var(--hue) 18%, var(--ground)); }
```

### What moves

Nothing in a theme moves by itself, and this is the one rule a theme must keep. The player writes a few custom properties from the time alone, and a theme draws with them:

| Property | Where | Runs |
|---|---|---|
| `--o` | each spoken part | 0 hidden, 1 full, in between once it has been read |
| `--lit` | each spoken part | 1 while it is being spoken, otherwise 0 |
| `--rise` | each spoken part | 1 to 0 as it arrives |
| `--a` | pieces of a title card, an equation, a diagram | 0 to 1 as the piece arrives |
| `--grow` | a title scene | 0 to 1 as its rule is drawn |
| `--draw` | a figure | 0 to 1 as it is uncovered |

So a band behind the sentence being read is one rule, with no script and no animation:

```css
span.u:not(.marker) { background: color-mix(in oklab, var(--hue) calc(var(--lit) * 22%), transparent); }
```

Do not write `transition`, `animation` or `@keyframes`, and do not give an element a layer of its own (`will-change`, `translate3d`, `backdrop-filter`). Frames are drawn by several pages at once, each starting from its own moment, so anything that depends on what was on the screen a moment ago comes out different from page to page. `tests/stage.test.js` draws moments of every built-in theme twice, once walked to and once jumped to, and fails if a pixel differs; run it after changing a theme here, and add your theme's id to its list if you want yours held to it.

A theme has no script. That is deliberate: a stylesheet cannot break the rule above by accident, and a theme from someone else cannot do anything but restyle.

### Faces

Put font files in the theme's folder and name them relative to the stylesheet. Use `font-display: block`, so a frame is never drawn in a stand-in face; the player waits for the faces before it measures anything. Keep the licence beside the files.

```css
@font-face { font-family: "Spectral"; src: url("fonts/Spectral-Regular.woff2") format("woff2"); font-weight: 400; font-display: block; }
:root { --serif: "Spectral", "Source Serif 4", serif; }
```

### Figures on a light ground

A figure is shown as it is, with one exception: an SVG drawn in dark ink for a white page is turned over on a dark ground by `--dark-ink-filter`. A light theme sets that to `none`, and gives figures drawn in light ink a dark plate so they can be seen:

```css
:root { --dark-ink-filter: none; }
.b-figure.ink-light img { background: #1b1712; border-radius: 4px; }
```

Photographs are never filtered.

## Where it is in the program

| What | Where |
|---|---|
| Finding and reading theme folders | `src/direct/themes.js` |
| The theme's ramp becoming the plan's numbers | `resolveLook()` in `src/direct/look.js` |
| Serving a theme's files | `GET /themes/<id>/<file>` in `src/server/server.js` |
| Loading the stylesheet before anything is measured | `loadTheme()` in `player/player.js` |
| The picker | `paintThemes()` in `ui/studio.js` |
| Tests | `tests/themes.test.js`, and the theme test in `tests/stage.test.js` |

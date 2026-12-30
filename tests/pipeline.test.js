// @ts-check
/** The text stages: a Markdown file becomes blocks, a script, a timeline and a plan. No browser, no voice. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { blockHtml } from '../src/direct/html.js';
import { buildPlan } from '../src/direct/plan.js';
import { aspectOf } from '../src/ingest/image-size.js';
import { leaveOut } from '../src/ingest/leave-out.js';
import { ingest, ingestText } from '../src/ingest/markdown.js';
import { chapterList, ffmetadata, srt } from '../src/render/captions.js';
import { blockParts } from '../src/speech/parts.js';
import { buildScript, toCheck, wordCount } from '../src/speech/script.js';
import { draftTimeline } from '../src/voice/timeline.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const sample = path.join(here, 'fixtures', 'sample.md');
const stage = { width: 1920, height: 1080, fps: 30 };
const assetUrl = (p) => `/asset?p=${encodeURIComponent(p)}`;

/** Every block including those inside quotes. */
const walk = (blocks) => blocks.flatMap((b) => (b.kind === 'quote' ? [b, ...walk(b.children)] : [b]));

test('ingest reads the fixture into the expected blocks', async () => {
  const doc = await ingest(sample);
  assert.equal(doc.source.title, 'Damped motion in five minutes');
  // The first level-1 heading names the document; front matter is kept as written.
  assert.equal(doc.meta.title, 'Sample');
  assert.deepEqual(doc.blocks.map((b) => b.kind), ['heading', 'paragraph', 'math', 'paragraph', 'heading', 'paragraph', 'list', 'figure', 'quote', 'table', 'code', 'heading', 'paragraph']);
  assert.deepEqual(doc.warnings, []);

  const figure = /** @type {any} */ (doc.blocks.find((b) => b.kind === 'figure'));
  assert.equal(figure.found, true);
  assert.equal(path.basename(figure.src), 'figure-regimes.svg');
  assert.equal(figure.width, 760);
  assert.ok(figure.aspect > 1 && figure.aspect < 3, `the picture's shape is known: ${figure.aspect}`);

  const quote = /** @type {any} */ (doc.blocks.find((b) => b.kind === 'quote'));
  assert.equal(quote.callout, 'note');
  assert.deepEqual(quote.title, [{ t: 'text', v: 'Why the envelope shrinks' }]);

  const list = /** @type {any} */ (doc.blocks.find((b) => b.kind === 'list'));
  assert.equal(list.items.length, 3);
  assert.equal(list.items[1].marker, '2.');
});

test('block ids are unique and do not change between runs', async () => {
  const a = await ingest(sample);
  const b = await ingest(sample);
  const ids = walk(a.blocks).map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, walk(b.blocks).map((x) => x.id));
});

test('Obsidian syntax: wikilinks are read as their shown text, embeds become figures', async () => {
  const doc = await ingestText('See [[Lecture 4|the fourth lecture]] and [[Notes]].\n\n![[missing-picture.png]]\n', path.join(here, 'fixtures', 'x.md'));
  const script = await buildScript(doc);
  assert.equal(script.utterances[0].spoken, 'See the fourth lecture and Notes.');
  const figure = /** @type {any} */ (doc.blocks[1]);
  assert.equal(figure.kind, 'figure');
  assert.equal(figure.found, false);
  assert.equal(doc.warnings.length, 1);
});

test('every spoken part has its place in the stage markup', async () => {
  // The script and the stage are both built from blockParts; this is what keeps them in step.
  const doc = await ingest(sample);
  for (const block of doc.blocks) {
    const { html } = blockHtml(block, assetUrl);
    for (const part of blockParts(block)) assert.ok(html.includes(`data-u="${part.u}"`), `${block.kind} ${part.u} is missing from its markup`);
  }
});

test('the script says what a listener needs to hear', async () => {
  const script = await buildScript(await ingest(sample));
  const said = script.utterances.filter((u) => u.kind === 'speech').map((u) => u.spoken);
  assert.equal(said[0], 'Damped motion in five minutes');
  assert.ok(said.includes('m y double prime, plus gamma y prime, plus k y equals 0.'));
  assert.ok(said.includes('One. Underdamped.'));
  assert.ok(said.some((s) => s.startsWith('Regime: Underdamped; Roots: complex pair')));
  assert.ok(said.includes('Overdamped; Roots: two real; Motion: slow return.'), 'later rows do not name their first column again');
  assert.ok(said.some((s) => s.includes('for example, a door closer')));
  assert.ok(!said.some((s) => /[$\\{}]|==/.test(s)), 'no markup reaches the voice');
  assert.equal(script.utterances.filter((u) => u.kind === 'hold').length, 2); // the figure and the code
  assert.ok(wordCount(script) > 150);
});

test('a draft timeline gives every utterance a window, in order', async () => {
  const script = await buildScript(await ingest(sample));
  const timeline = draftTimeline(script, 1);
  assert.equal(timeline.mode, 'draft');
  assert.equal(timeline.cues.length, script.utterances.length);
  let t = 0;
  for (const cue of timeline.cues) {
    assert.ok(cue.start >= t && cue.end > cue.start);
    t = cue.end;
  }
  assert.ok(timeline.duration >= t);
  assert.ok(draftTimeline(script, 1.25).duration < timeline.duration);
});

test('the plan tiles the whole duration and colours chapters by position', async () => {
  const doc = await ingest(sample);
  const timeline = draftTimeline(await buildScript(doc), 1);
  const plan = buildPlan(doc, timeline, { stage, assetUrl });
  assert.deepEqual(plan.scenes.map((s) => s.kind === 'column' ? s.items.map(i => i.kind).join('+') : s.kind),
    ['title', 'paragraph', 'math+paragraph', 'title', 'paragraph+list', 'figure', 'quote', 'table', 'code', 'heading+paragraph']);
  const continuous = buildPlan(doc, timeline, { stage, assetUrl, look: { composition: 'scroll' } });
  assert.deepEqual(continuous.scenes.map((s) => s.kind), ['title', 'column', 'title', 'column', 'figure', 'column']);
  const cues = (p) => p.scenes.flatMap(s => s.items?.flatMap(i => i.parts) ?? []);
  assert.deepEqual(cues(plan), cues(continuous));
  assert.equal(plan.scenes[0].start, 0);
  for (let i = 1; i < plan.scenes.length; i++) assert.equal(plan.scenes[i].start, plan.scenes[i - 1].end);
  assert.equal(plan.scenes.at(-1)?.end, plan.duration);
  assert.deepEqual(plan.chapters.map((c) => [c.title, c.hue]), [['Damped motion in five minutes', 0], ['Three regimes', 1]]);
  assert.equal(plan.audio, undefined);
  // Parts never run backwards inside a column.
  for (const scene of plan.scenes) {
    if (scene.kind === 'title') continue;
    const starts = scene.items.flatMap((item) => item.parts.map((p) => p.start));
    assert.deepEqual(starts, [...starts].sort((a, b) => a - b));
  }
});

test('headings that number themselves are not numbered again', async () => {
  const doc = await ingestText('# Guide\n\nIntro.\n\n## Part 1. First\n\nText.\n\n## Part 2. Second\n\nText.\n', path.join(here, 'fixtures', 'x.md'));
  const plan = buildPlan(doc, draftTimeline(await buildScript(doc), 1), { stage, assetUrl });
  const cards = /** @type {any[]} */ (plan.scenes.filter((s) => s.kind === 'title' && s.role === 'chapter'));
  assert.equal(cards.length, 2);
  assert.ok(cards.every((c) => c.number === undefined));
});

test('captions follow the cues and split long sentences evenly', async () => {
  const doc = await ingest(sample);
  const script = await buildScript(doc);
  const timeline = draftTimeline(script, 1);
  const text = srt(script, timeline);
  const blocks = text.trim().split('\n\n');
  assert.match(blocks[0], /^1\n00:00:00,000 --> 00:00:0\d,\d{3}\nDamped motion in five minutes$/);
  for (const block of blocks) assert.ok(block.split('\n')[2].length <= 92, block);
  // Captions cut from one sentence run on without a gap; none of them is a stray word or two.
  const cues = blocks.map((b) => ({ start: b.split('\n')[1].slice(0, 12), end: b.split('\n')[1].slice(17), text: b.split('\n')[2] }));
  for (let i = 1; i < cues.length; i++) {
    if (cues[i].start === cues[i - 1].end) assert.ok(cues[i].text.length >= 25 && cues[i - 1].text.length >= 25, `${cues[i - 1].text} | ${cues[i].text}`);
  }

  const plan = buildPlan(doc, timeline, { stage, assetUrl });
  assert.match(chapterList(plan), /^0:00 Damped motion in five minutes\n0:\d\d Three regimes\n$/);
  assert.ok(ffmetadata({ ...plan, title: 'a=b; c' }).startsWith(';FFMETADATA1\ntitle=a\\=b\\; c\n[CHAPTER]\n'));
});

test('a line of nothing but links between notes is left out', async () => {
  const doc = await ingestText(
    '# Lesson\n\n[[00 Start Here|Home]] · [[L02 Scales|← L02]] · [[L04 Walks|L04 →]]\n\nSee [[Notes]] and [[More notes]] for the proof.\n\n[[Appendix]]\n',
    path.join(here, 'fixtures', 'x.md'),
  );
  const paragraphs = doc.blocks.filter((b) => b.kind === 'paragraph').map((b) => b.inlines.map((i) => ('v' in i ? i.v : i.c?.[0]?.v)).join(''));
  assert.deepEqual(paragraphs, ['See Notes and More notes for the proof.', 'Appendix']);
});

test('a tall figure has a scene of its own, which its caption and the next paragraph share', async () => {
  const picture = '![[fixtures/figure-regimes.svg]]';
  const text = `# Doc\n\nBefore.\n\n${picture}\n\n*The caption. It has two sentences.*\n\nAbout the figure.\n\nAfter it.\n\n${picture}\n\n### A heading\n\nMore.\n`;
  const doc = await ingestText(text, path.join(here, 'x.md'));
  assert.deepEqual(doc.warnings, []);
  const script = await buildScript(doc);
  const timeline = draftTimeline(script, 1);
  const kinds = (look) => buildPlan(doc, timeline, { stage, assetUrl, look }).scenes.map((s) => (s.kind === 'title' ? 'title' : `${s.kind}:${s.items.map((i) => i.kind).join('+')}`));
  assert.deepEqual(kinds({}), ['title', 'column:paragraph', 'figure:figure+paragraph+paragraph', 'column:paragraph', 'figure:figure', 'column:heading+paragraph']);
  assert.deepEqual(kinds({ figures: 'column', composition: 'scroll' }), ['title', 'column:paragraph+figure+paragraph+paragraph+paragraph+figure+heading+paragraph']);
  // A picture much wider than it is tall fits the column with text in view, and stays there.
  for (const b of doc.blocks) if (b.kind === 'figure') b.aspect = 4;
  assert.ok(!kinds({}).some((k) => k.startsWith('figure')));
});

test('a picture on its own line inside a paragraph is a figure, and its caption is read', async () => {
  const doc = await ingestText('Text before it.\n![[fixtures/figure-regimes.svg]]\n*Four values of damping.*\n', path.join(here, 'x.md'));
  assert.deepEqual(doc.blocks.map((b) => b.kind), ['paragraph', 'figure', 'paragraph']);
  assert.deepEqual((await buildScript(doc)).utterances.map((u) => u.spoken), ['Text before it.', '', 'Four values of damping.']);
  assert.deepEqual(doc.warnings, []);
});

test('the shape of a picture is read from its file', () => {
  assert.ok((aspectOf(path.join(here, 'fixtures', 'figure-regimes.svg')) ?? 0) > 1);
  assert.equal(aspectOf(path.join(here, 'no-such-file.png')), undefined);
  assert.equal(aspectOf(path.join(here, 'x.test.js')), undefined);
});

test('what could not be read or shown as written is listed, and nothing else is', async () => {
  const fixture = await ingest(sample);
  assert.deepEqual(toCheck(fixture, await buildScript(fixture)), []);

  // A division laid out as an array has no reading; the figure's file does not exist. The rule,
  // the empty row of the table and the equation that can be read are as they were meant.
  const text = ['# Doc', '', 'Before.', '', '$$\\begin{array}{r|rr} 1 & 1 & -3\\\\ & & 1\\\\ \\hline & 1 & -2 \\end{array}$$', '', '$$x^2 = 1$$', '', '![[no-such-figure.png]]', '', '---', '', '| A | B |', '|---|---|', '| | |', '| one | two |', '', '> $$\\begin{array}{r|rr} 2 & 1 & 0\\\\ & & 2\\\\ \\hline & 1 & 2 \\end{array}$$', '', 'After.', ''].join('\n');
  const doc = await ingestText(text, path.join(here, 'fixtures', 'x.md'));
  const script = await buildScript(doc);
  const found = toCheck(doc, script);
  assert.deepEqual(found.map((c) => c.kind), ['equation', 'figure', 'equation']);
  assert.match(found[0].note, /Line 5 of the file/);
  assert.match(found[1].note, /no-such-figure\.png/);
  // Each is a line of the script, so the studio can go to it.
  for (const c of found) assert.ok(script.utterances.some((u) => u.id === c.id && u.kind === 'hold'));
  // An equation the user has chosen to show in silence is not a fault.
  const shown = toCheck(doc, await buildScript(doc, { reading: /** @type {any} */ ({ equations: 'show', tables: 'read' }) }));
  assert.deepEqual(shown.map((c) => c.kind), ['figure']);
});

test('a single block can be left out, and is listed with where it was', async () => {
  const doc = await ingestText('# Doc\n\nOne.\n\nTwo.\n\nThree.\n', path.join(here, 'fixtures', 'x.md'));
  const [, one, two] = doc.blocks;
  const reading = /** @type {any} */ ({ omitSections: [] });
  const { blocks, dropped } = leaveOut(doc.blocks, reading, [], [two.id, 'gone-from-the-file']);
  assert.equal(blocks.length, 3);
  assert.deepEqual(dropped, [{ block: two, after: one.id }]);
});

test('punctuation after a formula stays on the line of the formula', async () => {
  const doc = await ingestText('With $x = -a/2$. Then $z$; **bold $y$**, and $w$-axis.', 'tie.md');
  const { html } = blockHtml(doc.blocks[0], assetUrl);
  const tied = html.split('class="tie">').slice(1).map((rest) => /<\/span>(?:<\/strong>)?([.,;])<\/span>/.exec(rest)?.[1]);
  assert.deepEqual(tied, ['.', ';', ',']);
  assert.ok(html.includes('</strong>,</span>'), 'the comma is not bold');
  assert.equal(html.replace(/<[^>]*>/g, '').match(/[.;,]/g)?.join(''), '.;,.', 'each mark is shown once');
});

test('omitting a chapter preserves the chapter level and nested reading choices', async () => {
  const doc = await ingestText('# First\n\nOpening.\n\n# Second\n\n> > Keep this.\n> >\n> > ![[missing.png]]', sample);
  const reading = /** @type {any} */ ({ omitSections: [], figures: 'omit' });
  const { blocks, chapterLevel } = leaveOut(doc.blocks, reading, ['First']);
  assert.ok(!walk(blocks).some((b) => b.kind === 'figure'));
  const kept = { ...doc, blocks };
  const plan = buildPlan(kept, draftTimeline(await buildScript(kept)), { stage, assetUrl, chapterLevel });
  assert.deepEqual(plan.chapters.map((c) => c.title), ['Second']);
});

test('an empty table row holds without sending punctuation to a voice', async () => {
  const doc = await ingestText('| A | B |\n|---|---|\n| | |\n| one | two |', sample);
  const [empty, row] = (await buildScript(doc)).utterances;
  assert.equal(empty.kind, 'hold');
  assert.ok(empty.holdSec > 0);
  assert.equal(row.kind, 'speech');
});

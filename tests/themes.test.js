// @ts-check
/**
 * Themes are plug and play, as voices are: a theme is a folder with a `theme.json` and a
 * stylesheet. The user's themes in these tests are in a settings folder of their own.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const cache = process.env.RHAPSODE_CACHE ?? path.join(process.env.HOME ?? '', '.cache', 'rhapsode');
const scratch = mkdtempSync(path.join(cache, 'test-themes-'));
process.env.RHAPSODE_CONFIG = path.join(scratch, 'config');
const { listThemes, themeFile, themeOf } = await import('../src/direct/themes.js');
const { DEFAULT_THEME, RAMPS, resolveLook } = await import('../src/direct/look.js');
const { describeSettings, saveSettings } = await import('../src/settings.js');
const { buildPlan } = await import('../src/direct/plan.js');
const { leaveOut } = await import('../src/ingest/leave-out.js');
const { ingestText } = await import('../src/ingest/markdown.js');
const { buildScript } = await import('../src/speech/script.js');
const { draftTimeline } = await import('../src/voice/timeline.js');
const { defaultConfig } = await import('../src/config.js');

/** Puts a theme in the user's folder. */
function add(id, manifest, css = ':root { --ground: #101010; }') {
  const dir = path.join(scratch, 'config', 'themes', id);
  mkdirSync(dir, { recursive: true });
  if (manifest) writeFileSync(path.join(dir, 'theme.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  if (css) writeFileSync(path.join(dir, 'theme.css'), css);
}

test('the themes that come with Rhapsode are found, the default first, each with its picture', () => {
  const { themes, problems } = listThemes();
  assert.deepEqual(problems, []);
  assert.equal(themes[0].id, DEFAULT_THEME);
  assert.deepEqual(themes.map((t) => t.id).sort(), ['drafting', 'folio', 'marquee', 'nocturne']);
  for (const theme of themes) {
    assert.equal(theme.own, false);
    assert.ok(theme.name && theme.tagline, `${theme.id} has a name and a line about it`);
    assert.ok(existsSync(path.join(theme.dir, theme.style)));
    assert.ok(theme.preview && existsSync(path.join(theme.dir, theme.preview)), `${theme.id} has its picture`);
  }
});

test('a folder in the settings is a theme, and one named as a built-in theme stands in for it', () => {
  add('slate', { name: 'Slate', tagline: 'Mine', ramp: { from: 200, span: 40, chroma: 0.08, light: 0.8 } });
  add('folio', { name: 'My folio' });
  add('broken', '{ not json');
  add('no-style', { name: 'No style' }, '');
  const { themes, problems } = listThemes();
  const slate = themes.find((t) => t.id === 'slate');
  assert.ok(slate?.own);
  assert.deepEqual(slate.ramp, { from: 200, span: 40, chroma: 0.08, light: 0.8 });
  assert.equal(themes.find((t) => t.id === 'folio')?.name, 'My folio');
  assert.deepEqual(problems.map((p) => p.id).sort(), ['broken', 'no-style']);
  // Files are served from the theme's own folder and from nowhere else.
  assert.equal(themeFile('slate', 'theme.css'), path.join(scratch, 'config', 'themes', 'slate', 'theme.css'));
  assert.equal(themeFile('slate', '../folio/theme.css'), null);
  assert.equal(themeFile('nowhere', 'theme.css'), null);
});

test('a theme that cannot be used gives way to the default, with the reason', () => {
  const { theme, problem } = themeOf('gone');
  assert.equal(theme.id, DEFAULT_THEME);
  assert.match(problem ?? '', /"gone"/);
  assert.equal(themeOf('slate').problem, undefined);
});

test('the settings take a theme that exists and refuse one that does not', () => {
  assert.throws(() => saveSettings({ 'look.theme': 'gone' }), /no theme named/i);
  saveSettings({ 'look.theme': 'slate' });
  const told = describeSettings();
  assert.equal(told.theme.id, 'slate');
  assert.equal(told.ramps.theme.from, 200);
  assert.ok(told.themes.some((t) => t.id === 'slate' && t.own));
  saveSettings({ 'look.theme': DEFAULT_THEME });
});

test('a ramp changes the hues, and the theme decides how light and how strong they are', () => {
  const paper = { id: 'paper', ramp: { from: 25, span: 215, chroma: 0.13, light: 0.47 } };
  assert.deepEqual(pick(resolveLook({}, paper)), { theme: 'paper', from: 25, span: 215, chroma: 0.13, light: 0.47 });
  const ember = resolveLook({ ramp: 'ember' }, paper);
  assert.equal(ember.from, RAMPS.ember.from);
  assert.equal(ember.light, 0.47);
  assert.ok(ember.chroma > RAMPS.ember.chroma);
  // On the stage's own theme a ramp is drawn exactly as it is named.
  assert.deepEqual(pick(resolveLook({ ramp: 'ember' })), { theme: DEFAULT_THEME, from: 18, span: 76, chroma: 0.115, light: 0.84 });
  // The ramp without colour is the ink: light on a dark theme, dark on a light one.
  assert.equal(resolveLook({ ramp: 'ink' }).light, 0.95);
  assert.ok(resolveLook({ ramp: 'ink' }, paper).light < 0.4);
  assert.equal(resolveLook({ face: 'sans' }).face, 'sans');
  assert.equal(resolveLook({}).face, 'theme');
});
const pick = ({ theme, from, span, chroma, light }) => ({ theme, from, span, chroma, light });

const stage = { width: 1920, height: 1080, fps: 30 };
const guide = ['# Guide', '', '## Part 1. First', '', '*Deep dive: [[L01 Slopes|L01]] to [[L04 Models|L04]]*', '', 'A sentence of the first part.', '', '```mermaid', 'flowchart TD', '  A[One] --> B[Two]', '```', '', '## Part 2. Second', '', 'A sentence of the second part.', ''].join('\n');

async function planOf(reading) {
  const doc = await ingestText(guide, path.join(scratch, 'guide.md'));
  const settings = { ...defaultConfig().reading, ...reading };
  doc.blocks = leaveOut(doc.blocks, settings).blocks;
  const script = await buildScript(doc, { reading: settings });
  return { script, plan: buildPlan(doc, draftTimeline(script, 1), { stage, assetUrl: (p) => p, reading: settings }) };
}

test('a line of cross-references under a chapter heading goes on its card and is not read', async () => {
  const { script, plan } = await planOf({});
  const cards = plan.scenes.filter((s) => s.kind === 'title' && s.role === 'chapter');
  assert.equal(cards.length, 2);
  assert.match(cards[0].note ?? '', /Deep dive/);
  assert.equal(cards[1].note, undefined);
  assert.ok(!script.utterances.some((u) => /Deep dive/.test(u.display)));

  const read = await planOf({ references: 'read' });
  assert.ok(read.script.utterances.some((u) => /Deep dive/.test(u.display)));
  assert.equal(read.plan.scenes.find((s) => s.kind === 'title' && s.role === 'chapter')?.note, undefined);
});

test('a diagram has the stage to itself', async () => {
  const { plan } = await planOf({});
  const scene = plan.scenes.find((s) => s.kind === 'figure');
  assert.ok(scene && scene.kind === 'figure');
  assert.deepEqual(scene.items.map((i) => i.kind), ['diagram']);
});

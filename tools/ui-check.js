// @ts-check
/**
 * Presses the studio's controls in a headless browser and reports, control by control, whether
 * each did what it says. It changes settings, adds an engine and makes files, so it works in
 * settings, work and videos folders of its own, made new under <out-dir> on every run:
 *
 *   node tools/ui-check.js <out-dir> [--make]
 *
 * With --make it also makes one video and one audio file of the test document through the
 * interface. It never presses a button that opens a folder or a player on the desktop, and it
 * never moves anything to the wastebasket.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [outDir, ...flags] = process.argv.slice(2);
if (!outDir) {
  console.error('usage: node tools/ui-check.js <out-dir> [--make]');
  process.exit(2);
}
const make = flags.includes('--make');
const out = path.join(path.resolve(outDir), new Date().toISOString().replace(/[:.]/g, '-'));
// Rhapsode reads these two when its modules load, so they are set first and the modules loaded after.
process.env.RHAPSODE_CONFIG = path.join(out, 'settings');
process.env.RHAPSODE_CACHE = path.join(out, 'work');
mkdirSync(process.env.RHAPSODE_CONFIG, { recursive: true });
writeFileSync(path.join(process.env.RHAPSODE_CONFIG, 'config.json'), JSON.stringify({ outputDir: path.join(out, 'videos') }, null, 2) + '\n');
const { CONFIG_DIR, findBrowser } = await import('../src/config.js');
const { startServer } = await import('../src/server/server.js');
console.log(`Working in ${out}\n`);
const docs = path.join(out, 'docs');
mkdirSync(docs, { recursive: true });
for (const [name, body] of [
  ['one', '# One\n\nA first short note. It has two sentences.\n'],
  ['two', '# Two\n\nA second short note, read after the first.\n'],
  ['three', '# Three\n\nA third short note. It is the one that is cancelled.\n'],
])
  writeFileSync(path.join(docs, `${name}.md`), body);
const sample = path.resolve('tests/fixtures/sample.md');
// A document with two things in it that cannot be read or shown as written.
const faulty = path.join(out, 'more', 'faulty.md');
mkdirSync(path.dirname(faulty), { recursive: true });
writeFileSync(faulty, '# Faulty\n\nA sentence before.\n\n$$\\begin{array}{r|rr} 1 & 1 & -3\\\\ & & 1\\\\ \\hline & 1 & -2 \\end{array}$$\n\nA sentence between.\n\n![[no-such-figure.png]]\n\nA sentence after.\n');

const server = await startServer();
const browser = await chromium.launch({ executablePath: findBrowser(), headless: true, args: ['--force-device-scale-factor=1', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1560, height: 980 } });
/** @type {string[]} */
const noise = [];
page.on('pageerror', (err) => noise.push(`page error: ${err.message}`));
page.on('console', (msg) => msg.type() === 'error' && !/status of 4\d\d/.test(msg.text()) && noise.push(`console: ${msg.text()}`));

let passed = 0;
/** @type {string[]} */
const failed = [];
async function check(name, fn) {
  try {
    const note = await fn();
    passed++;
    console.log(`ok    ${name}${note ? `  (${note})` : ''}`);
  } catch (err) {
    failed.push(name);
    console.log(`FAIL  ${name}\n      ${/** @type {Error} */ (err).message.split('\n')[0]}`);
    await page.screenshot({ path: path.join(out, `fail-${failed.length}.png`) }).catch(() => {});
  }
}
const expect = (ok, message) => {
  if (!ok) throw new Error(message);
};
const get = async (url) => (await fetch(server.url + url)).json();
const settings = async () => (await get('/api/settings')).settings;
const until = (fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { timeout });
const text = (selector) => page.locator(selector).first().innerText();
const shot = async (name) => {
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, `${name}.png`) });
};
/** Sets a slider and tells the page it was let go. */
const slide = (selector, value) =>
  page.locator(selector).evaluate((node, v) => {
    /** @type {HTMLInputElement} */ (node).value = String(v);
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
/** The player's stage inside the preview. */
const stage = (fn, arg) => page.frameLocator('#stage').locator('#stage').evaluate(fn, arg);
/** Waits until the preview shows the latest drawing that was asked for. */
const previewReady = async () => {
  await page.waitForTimeout(500);
  await until(() => {
    const frame = document.getElementById('frame');
    return Boolean(frame?.dataset.drawn) && frame?.dataset.drawn === frame?.dataset.asked;
  });
};
/** Whether the page would ask before its window is closed. The event is made up here, so no dialog opens. */
const asksBeforeClosing = () => page.evaluate(() => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
});
const jobsQuiet = async (timeout = 300000) => {
  for (const started = Date.now(); Date.now() - started < timeout; await page.waitForTimeout(500)) {
    const list = await get('/api/jobs');
    if (!list.some((j) => j.status === 'queued' || j.status === 'running')) return list;
  }
  throw new Error('Jobs were still running at the end of the wait.');
};

// ───────────────────────────── Library ─────────────────────────────

await page.goto(`${server.url}/ui/`);
await until(() => document.querySelectorAll('#files tr').length > 0 || !document.getElementById('library-note')?.hidden, null, 30000);
const place = (name) => page.locator('#roots button[aria-pressed]', { hasText: name }).first();
const firstName = () => page.locator('#files .c-name button').first().innerText();

await check('library: Studio, before anything has been opened, says how a document is opened', async () => {
  await page.click('#nav [data-go="studio"]');
  await until(() => !document.getElementById('library-say')?.hidden);
  expect((await page.isVisible('#library')) && (await page.isHidden('#studio')), 'The library is not the view shown.');
  return await text('#library-say');
});

await check('library: a folder narrows the list, All files widens it', async () => {
  const folders = page.locator('#roots li[data-root] button[aria-pressed]');
  expect((await folders.count()) > 0, 'No folders are shown.');
  const all = await text('#count');
  await folders.first().click();
  await until(() => document.querySelector('#roots li[data-root] button')?.getAttribute('aria-pressed') === 'true');
  const narrowed = await text('#count');
  await place('All files').click();
  await until((want) => document.getElementById('count')?.textContent === want, all);
  return `${all}; ${narrowed} in the first folder`;
});

await check('library: the columns sort, and a long list goes on over pages', async () => {
  const newest = await firstName();
  await page.click('.files-table th [data-sort="name"]');
  await until((was) => document.querySelector('#files .c-name button')?.textContent !== was, newest);
  const names = await page.locator('#files .c-name button').allInnerTexts();
  const by = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  expect(names.slice(0, 30).every((n, i) => i === 0 || by.compare(names[i - 1], n) <= 0), 'The names are not in order.');
  expect((await page.getAttribute('.files-table th [data-sort="name"]', 'aria-sort')) === 'ascending', 'The heading does not say it sorts.');
  let pages = 'one page';
  if (await page.isVisible('#pages')) {
    await page.click('#page-on');
    await until((was) => document.querySelector('#files .c-name button')?.textContent !== was, names[0]);
    expect(/^201 to /.test(await text('#page-text')), `It says “${await text('#page-text')}”.`);
    pages = await text('#page-text');
    await page.click('#page-back');
    await until((want) => document.querySelector('#files .c-name button')?.textContent === want, names[0]);
  }
  await page.click('.files-table th [data-sort=""]');
  await until((want) => document.querySelector('#files .c-name button')?.textContent === want, newest);
  return pages;
});

await check('library: files can be chosen, with the voice they are made in, and cleared', async () => {
  const boxes = page.locator('#files .c-pick input');
  expect((await boxes.count()) >= 2, 'Fewer than two files are listed.');
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  expect((await text('#chosen-count')) === '2 files chosen', `The bar says “${await text('#chosen-count')}”.`);
  expect((await page.locator('#chosen-engine option').first().innerText()).startsWith('Automatic'), 'Automatic is not offered.');
  await page.selectOption('#chosen-engine', 'piper');
  expect((await page.locator('#chosen-voice option').count()) > 0, 'No voices are offered for Piper.');
  await shot('check-chosen');
  await page.click('#chosen-clear');
  expect(await page.locator('#chosen').isHidden(), 'The bar stayed after Clear.');
});

await check('library: a pasted folder path can be browsed and added to the library', async () => {
  await page.fill('#query', docs);
  await until(() => document.querySelector('#files .c-name button')?.textContent?.startsWith('Browse '));
  await page.click('#files .c-name button');
  await page.waitForSelector('#browse:not([hidden])');
  expect((await page.locator('#files tr').count()) === 3, 'The three test files are not listed.');
  await page.click('#browse-add');
  await until(() => document.querySelectorAll('#files tr').length === 3 && document.getElementById('browse')?.hidden, null, 20000);
  expect((await settings()).libraryRoots.includes(docs), 'The folder is not among the library’s folders.');
  expect((await page.locator('#roots button[aria-pressed="true"]').innerText()).endsWith('docs'), 'The new folder is not the one shown.');
});

await check('library: every file of a folder can be chosen and queued as audio', async () => {
  await page.check('#pick-all');
  expect((await text('#chosen-count')) === '3 files chosen', `The bar says “${await text('#chosen-count')}”.`);
  await page.selectOption('#chosen-engine', 'piper');
  await page.click('#chosen-audio');
  await until(() => !document.getElementById('videos')?.hidden);
  await page.waitForSelector('#queue li');
  // Closing the window ends the program and what it is making, so the page asks first.
  expect(await asksBeforeClosing(), 'With three files waiting to be made, the window could be closed without a question.');
  await shot('check-queue');
});

await check('videos: waiting jobs can be reordered and cancelled, the others finish and are listed', async () => {
  const row = page.locator('#queue li', { hasText: 'three' });
  // The job can begin before it is reached on a fast machine, so each press may miss.
  const sooner = await row.locator('button', { hasText: '↑' }).click({ timeout: 1500 }).then(() => true, () => false);
  const pressed = await row.locator('button', { hasText: 'Cancel' }).click({ timeout: 2000 }).then(() => true, () => false);
  const list = await jobsQuiet();
  const done = list.filter((j) => j.status === 'done').map((j) => j.title);
  const cancelled = list.filter((j) => j.status === 'cancelled').map((j) => j.title);
  const broke = list.filter((j) => j.status === 'failed');
  expect(!broke.length, `A job failed: ${broke[0]?.error}`);
  if (pressed) expect(cancelled.join() === 'three', `Cancel was pressed on “three”; cancelled: ${cancelled.join(', ') || 'none'}.`);
  await until((n) => document.querySelectorAll('#finished tr').length === n, done.length);
  expect(await page.isVisible('#queue-note'), 'The empty queue does not say so.');
  expect(!(await asksBeforeClosing()), 'With nothing being made, the page still asks before its window closes.');
  await until(() => !document.getElementById('result')?.hidden);
  expect(/^Audio ready/.test(await text('#result-text')), `The foot says “${await text('#result-text')}”.`);
  await shot('check-videos');
  await page.click('#result-close');
  expect(await page.locator('#foot').isHidden(), 'The foot stayed after it was hidden.');
  return `made: ${done.join(', ')}; cancelled: ${cancelled.join(', ') || 'none'}${sooner ? '; moved up' : ''}${pressed ? '' : ' (Cancel was not reached in time)'}`;
});

await check('videos: a job that failed says why, can be tried again, and dismissed', async () => {
  const gone = path.join(docs, 'gone.md');
  await fetch(`${server.url}/api/batch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths: [gone], only: 'audio', engine: 'piper' }) });
  const row = page.locator('#queue li', { hasText: 'could not be made' });
  await row.waitFor({ timeout: 15000 });
  expect((await row.locator('.problem').innerText()).length > 8, 'No reason is given.');
  const before = await row.getAttribute('data-job');
  await row.locator('button', { hasText: 'Try again' }).click();
  await until((id) => { const li = document.querySelector('#queue li'); return li && li.getAttribute('data-job') !== id && /could not/.test(li.textContent ?? ''); }, before);
  await page.locator('#queue li button', { hasText: 'Dismiss' }).click();
  await until(() => !document.querySelector('#queue li'));
});

await check('library: a folder can be taken out of the library again', async () => {
  await page.click('#nav [data-go="library"]');
  const row = page.locator(`#roots li[data-root="${docs}"]`);
  await row.hover();
  await row.locator('.take-out').click();
  await until((dir) => !document.querySelector(`#roots li[data-root="${dir}"]`), docs);
  expect(!(await settings()).libraryRoots.includes(docs), 'The folder is still among the library’s folders.');
});

// ───────────────────────────── Studio ─────────────────────────────

await page.fill('#query', sample);
await until(() => document.querySelector('#files .c-name button')?.textContent?.startsWith('Open '));
await page.click('#files .c-name button');
await until(() => !document.getElementById('studio')?.hidden && document.getElementById('total')?.textContent !== '0:00');
await previewReady();
await check('studio: opening a document does not bring back a result that was hidden', async () => {
  expect(await page.locator('#result').isHidden(), `The foot says “${await text('#result-text')}”.`);
});
const fullLength = await text('#total');
/** A row of the script, pointed at, so that what can be done with it is there. */
const said = async (has) => {
  const row = page.locator('#script > li:not(.chapter)', { hasText: has }).first();
  await row.hover();
  return row;
};

await check('library: an opened file is listed under Recent', async () => {
  await page.click('#nav [data-go="library"]');
  await place('Recent').click();
  await until(() => document.querySelectorAll('#files tr').length >= 1 && document.querySelector('.files-table .c-when button')?.textContent === 'Opened');
  expect((await firstName()) === 'sample', `The first is “${await firstName()}”.`);
  await place('All files').click();
  await page.click('#nav [data-go="studio"]');
});

await check('anywhere: Ctrl K finds files and does things', async () => {
  await page.keyboard.press('Control+k');
  await page.waitForSelector('#commands[open]');
  expect(/sample|Damped/.test(await text('#commands-list')), 'The file opened lately is not offered.');
  await page.keyboard.type('chapters nobody wrote');
  await until(() => /Nothing here/.test(document.getElementById('commands-list')?.textContent ?? ''));
  await page.fill('#commands-query', 'voic');
  await until(() => document.querySelector('#commands-list li b')?.textContent === 'Voices');
  await shot('check-commands');
  await page.keyboard.press('Enter');
  await until(() => !document.getElementById('voices')?.hidden);
  await page.keyboard.press('Control+k');
  await page.keyboard.type('studio');
  await until(() => document.querySelector('#commands-list li b')?.textContent === 'Studio');
  await page.keyboard.press('Enter');
  await until(() => !document.getElementById('studio')?.hidden);
});

await check('studio: the sentences before and after, and playing', async () => {
  await page.locator('#script .go').nth(1).click();
  const at = await text('#now');
  await page.click('#on');
  const next = await text('#now');
  expect(next !== at, 'The next sentence is where the first was.');
  await page.click('#back');
  expect((await text('#now')) === at, 'It did not go back.');
  await page.click('#play');
  await until((was) => document.getElementById('now')?.textContent !== was, at);
  await page.click('#play');
  expect((await page.getAttribute('#play', 'aria-label')) === 'Play', 'It did not pause.');
});

await check('studio: what is written and what is said are both shown', async () => {
  await page.locator('#script > li', { hasText: 'One repeated root' }).locator('.go').click();
  expect(await page.locator('#said').isHidden(), 'The same words are shown twice.');
  await page.locator('#script > li', { hasText: 'Critically damped.' }).locator('.go').click();
  expect(await page.isVisible('#said'), 'Nothing is shown as said.');
  return (await text('#said')).replace(/\s+/g, ' ');
});

await check('studio: a chapter can be left out of this video and put back', async () => {
  const row = page.locator('#script > li.chapter').nth(1);
  await row.hover();
  await row.locator('.acts button').click();
  await page.waitForSelector('#script > li.chapter.omitted');
  await previewReady();
  const shorter = await text('#total');
  expect(shorter !== fullLength, 'The length did not change.');
  await shot('check-left-out');
  await page.locator('#script > li.chapter.omitted .acts button', { hasText: 'Put back' }).click();
  await until(() => !document.querySelector('#script > li.omitted'));
  await previewReady();
  expect((await text('#total')) === fullLength, 'The length did not come back.');
  return `${fullLength} became ${shorter}`;
});

await check('studio: one block can be left out, stays in its place, and is put back', async () => {
  const row = await said('Regime: Underdamped');
  await row.locator('.acts button', { hasText: 'Leave out' }).click();
  await page.waitForSelector('#script > li.dropped');
  await previewReady();
  expect((await text('#total')) !== fullLength, 'The length did not change.');
  expect(/1 block left out/.test(await text('#narration')), `It says “${await text('#narration')}”.`);
  await shot('check-block-out');
  await page.locator('#script > li.dropped button', { hasText: 'Put back' }).click();
  await until(() => !document.querySelector('#script > li.dropped'));
  await previewReady();
  expect((await text('#total')) === fullLength, 'The length did not come back.');
  // The same from under the preview.
  await page.locator('#script > li', { hasText: 'Here m is the mass' }).locator('.go').click();
  await page.click('#skip-now');
  await page.waitForSelector('#script > li.dropped');
  await previewReady();
  await page.locator('#script > li.dropped button').click();
  await until(() => !document.querySelector('#script > li.dropped'));
  await previewReady();
});

await check('studio: one sentence can be reworded and restored', async () => {
  const row = await said('Every result here follows');
  await row.locator('.acts button', { hasText: 'Reword' }).click();
  await row.locator('textarea').fill('Every result on this page follows from one equation.');
  await shot('check-reword');
  await row.locator('.reword-actions button', { hasText: 'Save' }).click();
  await until(() => document.querySelector('#script li.reworded .go span')?.textContent === 'Every result on this page follows from one equation.');
  expect(/1 sentence reworded/.test(await text('#narration')), `The narration line says “${await text('#narration')}”.`);
  await previewReady();
  await page.locator('#script li.reworded .go').click();
  await page.click('#reword-now');
  await page.locator('#script li.reworded .reword-actions button', { hasText: 'Use the file' }).click();
  await until(() => !document.querySelector('#script li.reworded'));
  expect((await page.locator('#script > li', { hasText: 'Every result here follows' }).count()) === 1, 'The file’s words did not come back.');
  await previewReady();
});

await check('studio: finding in the script, chapters only, following', async () => {
  expect(await page.locator('#to-check').isHidden(), 'A document with nothing wrong in it offers places to check.');
  await page.fill('#script-find', 'root');
  const found = Number((await text('#script-count')).split(' ')[0]);
  expect(found >= 3, `It found ${found}.`);
  expect((await page.locator('#script mark').count()) >= 3, 'What was found is not marked.');
  const before = await text('#now');
  await page.press('#script-find', 'Enter');
  expect((await text('#now')) !== before, 'Enter did not go to the next one.');
  await page.fill('#script-find', 'zebra');
  expect(/Nothing in this document/.test(await text('#script .none')), 'Finding nothing is not said.');
  await page.fill('#script-find', '');
  expect(await page.locator('#script .none').count().then((n) => n === 0), 'The message stayed.');
  await page.click('#script-chapters');
  expect((await page.locator('#script > li:visible').count()) === 2, 'More than the two chapters are shown.');
  await page.click('#script-chapters');
  await page.click('#script-follow');
  expect((await page.getAttribute('#script-follow', 'aria-pressed')) === 'false', 'Follow stayed on.');
  await page.click('#script-follow');
  await page.locator('#script .go').nth(2).focus();
  await page.keyboard.press('ArrowDown');
  expect(await page.evaluate(() => document.activeElement === document.querySelectorAll('#script .go')[3]), 'The arrow key did not move to the next row.');
  return `${found} found`;
});

await check('timeline: looking closer, the map, the whole document, and the keyboard', async () => {
  expect(await page.locator('#minimap').isHidden(), 'The map is shown with the whole document on show.');
  await page.click('#zoom-in');
  await page.click('#zoom-in');
  expect(await page.isVisible('#minimap'), 'The map is not shown.');
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await page.locator('#minimap').boundingBox());
  await page.mouse.click(box.x + box.width * 0.9, box.y + box.height / 2);
  await shot('check-timeline');
  await page.click('#zoom-fit');
  expect(await page.locator('#minimap').isHidden(), 'The map stayed.');
  await page.focus('#score');
  await page.keyboard.press('Home');
  expect((await text('#now')) === '0:00', 'Home did not go to the start.');
  await page.keyboard.press('ArrowRight');
  expect((await text('#now')) === '0:05', `The right arrow went to ${await text('#now')}.`);
  await page.keyboard.press('PageDown');
  const chapter = await text('#now');
  await page.keyboard.press('Shift+ArrowLeft');
  expect((await text('#now')) !== chapter, 'Shift and the left arrow did not go to the sentence before.');
  await page.keyboard.press('Home');
  await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement).blur());
  await page.keyboard.press('ArrowRight');
  expect((await text('#now')) === '0:05', `Away from the timeline the right arrow went to ${await text('#now')}.`);
  await page.keyboard.press('ArrowLeft');
  expect((await text('#now')) === '0:00', 'Away from the timeline the left arrow did not go back.');
  return `the second chapter at ${chapter}`;
});

await check('voice: Automatic, readiness, and the voice new videos start with', async () => {
  await page.click('#tab-voice');
  expect((await page.locator('#engine option').first().innerText()).startsWith('Automatic'), 'Automatic is not first.');
  await page.selectOption('#engine', 'piper');
  await until(() => /of the \d+ sentences|\d+ sentences are|None of the/.test(document.getElementById('ready-text')?.textContent ?? ''));
  const ready = await text('#ready-text');
  await page.click('#use-default');
  await until(async () => (await (await fetch('/api/settings')).json()).settings.engine === 'piper');
  await until(() => document.getElementById('use-note')?.textContent !== '');
  await page.selectOption('#engine', 'auto');
  expect(/best voice that can run|No engine can run/.test(await text('#engine-why')), 'What Automatic means is not said.');
  if (await page.isEnabled('#use-default')) {
    await page.click('#use-default');
    await until(async () => (await (await fetch('/api/settings')).json()).settings.engine === 'auto');
  }
  await page.selectOption('#engine', 'piper');
  return `${ready} ${await text('#score-note')}`;
});

// The length to a hundredth of a second, from the server: the clock on the page shows whole seconds only.
const key = (await (await fetch(`${server.url}/api/open`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: sample }) })).json()).key;
const lengthNow = async () => (await get(`/api/doc/${key}`)).duration;
async function lengthBecomes(test, what) {
  for (let i = 0; i < 60; i++, await page.waitForTimeout(250)) {
    const d = await lengthNow();
    if (test(d)) {
      await previewReady();
      return d;
    }
  }
  throw new Error(what);
}

await check('reading: equations shown in silence, pauses, sections left out everywhere', async () => {
  await page.click('#tab-reading');
  const full = await lengthNow();
  const differs = (d) => Math.abs(d - full) > 0.005;
  const same = (d) => !differs(d);
  await page.selectOption('#r-equations', 'show');
  const silent = await lengthBecomes(differs, 'Showing equations in silence did not change the length.');
  expect((await settings()).reading.equations === 'show', 'The setting was not saved.');
  await page.selectOption('#r-equations', 'read');
  await lengthBecomes(same, 'Reading equations aloud again did not restore the length.');
  await slide('#r-pauses', 1.5);
  const slower = await lengthBecomes((d) => d > full + 0.5, 'Longer pauses did not lengthen the video.');
  await slide('#r-pauses', 1);
  await lengthBecomes(same, 'The pauses did not go back.');
  await slide('#r-holds', 2);
  const held = await lengthBecomes((d) => d > full + 0.5, 'More time on silent blocks did not lengthen the video.');
  await slide('#r-holds', 1);
  await lengthBecomes(same, 'The time on silent blocks did not go back.');
  await page.selectOption('#r-code', 'omit');
  const noCode = await lengthBecomes((d) => d < full - 0.5, 'Leaving code out did not shorten the video.');
  await page.selectOption('#r-code', 'show');
  await lengthBecomes(same, 'The code did not come back.');
  await page.fill('#r-omit', 'Three regimes');
  await page.locator('#r-omit').blur();
  await lengthBecomes((d) => d < full - 5, 'Leaving a section out of every video did not shorten this one.');
  expect(await page.locator('#script li.omitted .acts button').isDisabled(), 'The section is not marked as left out of every video.');
  await page.fill('#r-omit', '');
  await page.locator('#r-omit').blur();
  await lengthBecomes(same, 'The section did not come back.');
  const s = (n) => `${n.toFixed(1)} s`;
  return `${s(full)} as written; equation in silence ${s(silent)}; pauses at 1.5 ${s(slower)}; silent blocks at 2 ${s(held)}; without code ${s(noCode)}`;
});

await check('look: colour, size, typeface, text ahead, chapter cards, rail, head, line under the title', async () => {
  await page.click('#tab-look');
  await page.locator('#ramps .ramp', { hasText: 'Ember' }).click();
  await until(() => document.documentElement.style.getPropertyValue('--from') === '18');
  await previewReady();
  expect((await stage((node) => /** @type {HTMLElement} */ (node).style.getPropertyValue('--from'))) === '18', 'The stage kept its old colours.');
  await slide('#l-size', 1.15);
  await page.selectOption('#l-face', 'sans');
  await page.selectOption('#l-ahead', 'faint');
  await page.selectOption('#l-after', 'bright');
  await page.selectOption('#l-cards', 'false');
  await page.selectOption('#l-figures', 'column');
  await page.uncheck('#l-rail');
  await page.uncheck('#l-head');
  await page.selectOption('#l-under', 'words');
  await page.waitForSelector('#l-words-row:not([hidden])');
  await page.fill('#l-words', 'A test line');
  await page.locator('#l-words').blur();
  await until(async () => (await (await fetch('/api/settings')).json()).settings.look.underWords === 'A test line');
  await page.waitForTimeout(600);
  await previewReady();
  const seen = await stage((node) => ({
    k: /** @type {HTMLElement} */ (node).style.getPropertyValue('--k'),
    sans: node.classList.contains('sans'),
    noHead: node.classList.contains('no-head'),
    rail: Boolean(node.ownerDocument.getElementById('rail')),
    kicker: node.ownerDocument.querySelector('.kicker')?.textContent,
    titles: node.ownerDocument.querySelectorAll('.scene.title').length,
    figures: node.ownerDocument.querySelectorAll('.scene.figure').length,
  }));
  expect(seen.figures === 0, 'The figure kept a scene of its own.');
  expect(seen.k === '1.15', `Text size on the stage is ${seen.k}.`);
  expect(seen.sans && seen.noHead && !seen.rail, `Typeface, running head or rail did not follow: ${JSON.stringify(seen)}`);
  expect(seen.kicker === 'A test line', `Under the title: “${seen.kicker}”.`);
  const look = (await settings()).look;
  expect(look.ahead === 'faint' && look.after === 'bright' && look.chapterCards === false && look.figures === 'column', `Saved look: ${JSON.stringify(look)}`);
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await page.locator('#score').boundingBox());
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2);
  await shot('check-look');
  // Back to how it was: the colours and the typeface are the theme's again.
  await page.locator('#ramps .ramp').first().click();
  await slide('#l-size', 1);
  await page.selectOption('#l-face', 'theme');
  await page.selectOption('#l-ahead', 'hidden');
  await page.selectOption('#l-after', 'dimmed');
  await page.selectOption('#l-cards', 'true');
  await page.selectOption('#l-figures', 'stage');
  await page.check('#l-rail');
  await page.check('#l-head');
  await page.selectOption('#l-under', 'facts');
  await until(async () => {
    const l = (await (await fetch('/api/settings')).json()).settings.look;
    return l.ramp === 'theme' && l.size === 1 && l.face === 'theme' && l.chapterCards && l.figures === 'stage' && l.rail && l.head && l.under === 'facts';
  });
  await page.waitForTimeout(600);
  await previewReady();
  return `title scenes with cards off: ${seen.titles}`;
});

await check('look: a theme is chosen from its picture, changes the stage, and the first one brings it back', async () => {
  await page.click('#tab-look');
  const offered = await page.locator('#themes .theme').count();
  expect(offered >= 4, `Only ${offered} themes are offered.`);
  expect(await page.locator('#themes .theme img').evaluateAll((imgs) => imgs.length > 0 && imgs.every((i) => /** @type {HTMLImageElement} */ (i).complete && /** @type {HTMLImageElement} */ (i).naturalWidth > 0)), 'A theme has no picture.');
  const saved = (id) => until(async (want) => (await (await fetch('/api/settings')).json()).settings.look.theme === want, id);
  const ground = () => stage((node) => getComputedStyle(node).backgroundColor);
  const before = await ground();
  await page.locator('#themes .theme', { hasText: 'Folio' }).click();
  await saved('folio');
  await previewReady();
  const paper = await ground();
  expect(paper !== before, `The stage kept its ground, ${paper}.`);
  expect((await text('#themes .theme[aria-checked="true"]')).includes('Folio'), 'The theme in use is not the one marked.');
  expect((await text('#theme-line')).length > 10, 'The theme in use is not described.');
  expect((await text('#ramps .ramp[aria-checked="true"]')).startsWith('Theme'), 'The colours are not the theme’s own.');
  await shot('check-theme');
  await page.locator('#themes .theme', { hasText: 'Nocturne' }).click();
  await saved('nocturne');
  await previewReady();
  expect((await ground()) === before, 'The first theme did not come back.');
  return `ground ${before}, then ${paper}`;
});

await check('output: picture, frames, encoder list, files written, videos folder', async () => {
  await page.click('#tab-output');
  await until(() => document.querySelectorAll('#o-encoder option').length > 1, null, 30000);
  const encoders = await page.locator('#o-encoder option').evaluateAll((options) => options.map((o) => `${o.textContent}${/** @type {HTMLOptionElement} */ (o).disabled ? ' [off]' : ''}`));
  expect((await page.locator('#o-encoder').inputValue()) === 'auto' && /^Automatic \((graphics card|processor) now\)/.test(encoders[0]), `The encoder starts as “${encoders[0]}”.`);
  await page.selectOption('#o-encoder', 'libx264');
  await until(async () => (await (await fetch('/api/settings')).json()).settings.output.encoder === 'libx264');
  await page.selectOption('#o-encoder', 'auto');
  await until(async () => (await (await fetch('/api/settings')).json()).settings.output.encoder === 'auto');
  await page.selectOption('#o-height', '720');
  await page.selectOption('#o-fps', '60');
  await page.selectOption('#o-quality', 'small');
  await page.uncheck('#o-transcript');
  await until(async () => {
    const s = (await (await fetch('/api/settings')).json()).settings;
    return s.output.height === 720 && s.stage.fps === 60 && s.output.quality === 'small' && s.output.transcript === false;
  });
  await page.selectOption('#o-fps', '30');
  await page.selectOption('#o-quality', 'standard');
  await page.check('#o-transcript');
  const where = page.locator('#output .where');
  const first = (await settings()).outputDir;
  await where.locator('button', { hasText: 'Change' }).click();
  await where.locator('input').fill(path.join(out, 'elsewhere'));
  await where.locator('button', { hasText: 'Save' }).click();
  await until(async (want) => (await (await fetch('/api/settings')).json()).settings.outputDir === want, path.join(out, 'elsewhere'));
  await where.locator('button', { hasText: 'Change' }).click();
  await where.locator('input').fill(first);
  await where.locator('input').press('Enter');
  await until(async (want) => (await (await fetch('/api/settings')).json()).settings.outputDir === want, first);
  await shot('check-output');
  return encoders.join(' | ');
});

await check('studio: Hear this sentence speaks with the chosen voice', async () => {
  await page.click('#hear');
  await until(() => ['Stop', 'Hear this sentence'].includes(document.getElementById('hear')?.textContent ?? '') && !document.getElementById('hear')?.classList.contains('x'), null, 60000);
  await until(() => document.getElementById('hear')?.textContent !== 'Speaking', null, 60000);
  expect(await page.locator('#problem').isHidden(), `A problem is shown: ${await page.locator('#problem').innerText()}`);
});

if (make) {
  await check('studio: Make video writes a 1280 × 720 video and says so', async () => {
    await jobsQuiet();
    await page.click('#make');
    await page.waitForSelector('#job:not([hidden])');
    expect(/Step \d of 4/.test(await text('#job-text')) || /Waiting/.test(await text('#job-text')), `The foot says “${await text('#job-text')}”.`);
    await until(() => !document.getElementById('result')?.hidden, null, 400000);
    const said = await text('#result-text');
    expect(/^Video ready, \d+:\d\d long\./.test(said), `The result says “${said}”.`);
    const job = (await get('/api/jobs')).filter((j) => j.kind === 'render').pop();
    const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate,codec_name', '-of', 'csv=p=0', job.result.video], { encoding: 'utf8' });
    expect(probe.stdout.trim().startsWith('h264,1280,720'), `ffprobe reports ${probe.stdout.trim()}`);
    await shot('check-made');
    return `${probe.stdout.trim()}; ${path.basename(job.result.video)}`;
  });
  await check('studio: Audio only writes the narration and says so', async () => {
    await page.click('#make-audio');
    await until(() => /^Audio ready/.test(document.getElementById('result-text')?.textContent ?? ''), null, 120000);
    const job = (await get('/api/jobs')).filter((j) => j.kind === 'audio').pop();
    expect(existsSync(job.result.audio), 'The audio file is not there.');
    return path.basename(job.result.audio);
  });
}
await page.click('#tab-output');
await page.selectOption('#o-height', '1080');

// ───────────────────────────── Voices ─────────────────────────────

await page.click('#nav [data-go="voices"]');
await page.waitForSelector('#engine-list button');

await check('voices: the graphics cards are listed one by one, or why none can be used', async () => {
  await until(() => document.querySelectorAll('#cards li').length > 0);
  const rows = await page.locator('#cards li').allInnerTexts();
  return rows.map((r) => r.replace(/\s+/g, ' ')).join('; ');
});

await check('voices: Automatic says which engine it means, in what order, and can be chosen', async () => {
  await page.locator('#engine-list button', { hasText: 'Automatic' }).click();
  expect((await page.locator('.auto-list li').count()) >= 1, 'No order is shown.');
  const chosen = (await page.locator('.auto-list li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).join('; ');
  const use = page.locator('#engine-detail button', { hasText: 'Use for new videos' });
  if (await use.isEnabled()) await use.click();
  await until(async () => (await (await fetch('/api/settings')).json()).settings.engine === 'auto');
  return chosen;
});

await check('voices: the same words can be heard in several voices', async () => {
  await page.locator('#engine-list button', { hasText: 'Compare voices' }).click();
  expect((await page.locator('.slot').count()) === 3, 'There are not three voices to compare.');
  const slot = page.locator('.slot').nth(1);
  await slot.locator('select').first().selectOption('piper');
  await slot.locator('button').click();
  await until(() => /s of speech/.test(document.querySelectorAll('.slot')[1]?.querySelector('.hint')?.textContent ?? ''), null, 60000);
  await shot('check-compare');
  return slot.locator('.hint').innerText();
});

await check('voices: an engine can be heard, and made the one new videos start with', async () => {
  await page.locator('#engine-list button', { hasText: 'Piper' }).click();
  const detail = page.locator('#engine-detail');
  await detail.locator('button', { hasText: 'Hear it' }).click();
  await until(() => /s of speech/.test(document.querySelector('#engine-detail .audition .hint')?.textContent ?? ''), null, 60000);
  const heard = await detail.locator('.audition .hint').innerText();
  await slide('#engine-detail .audition input[type="range"]', 1.1);
  await detail.locator('button', { hasText: 'Use for new videos' }).click();
  await until(async () => (await (await fetch('/api/settings')).json()).settings.speed === 1.1);
  const s = await settings();
  expect(s.engine === 'piper', `The engine saved is ${s.engine}.`);
  await page.waitForTimeout(300);
  await slide('#engine-detail .audition input[type="range"]', 1);
  await page.locator('#engine-detail button', { hasText: 'Use for new videos' }).click();
  await until(async () => (await (await fetch('/api/settings')).json()).settings.speed === 1);
  return heard;
});

await check('voices: a speech server can be added, corrected, changed, and kept when Remove is declined', async () => {
  await page.click('#voices [data-add="http-openai"]');
  const form = page.locator('#engine-detail .engine-form');
  await form.locator('button', { hasText: 'Add this engine' }).click();
  await until(() => document.querySelector('#engine-detail > .problem')?.textContent === 'Give the engine a name.');
  await form.locator('[name="name"]').fill('Check server');
  await form.locator('[name="baseUrl"]').fill('http://127.0.0.1:9');
  await form.locator('[name="voices"]').fill('alpha, Alpha\nbeta');
  await form.locator('button', { hasText: 'Add this engine' }).click();
  await until(() => [...document.querySelectorAll('#engine-list b')].some((b) => b.textContent === 'Check server'));
  const file = path.join(CONFIG_DIR, 'engines', 'check-server', 'engine.json');
  expect(existsSync(file), 'No engine.json was written.');
  const again = page.locator('#engine-detail .engine-form');
  expect((await again.locator('[name="card"] option').count()) >= 1, 'The graphics card choice is missing.');
  await again.locator('[name="rank"]').fill('0.5');
  await again.locator('[name="memory"]').fill('6');
  await again.locator('[name="parallel"]').fill('4');
  await again.locator('[name="model"]').fill('m1');
  await again.locator('button', { hasText: 'Save' }).click();
  await until(() => document.querySelector('#engine-detail .saved')?.textContent === 'Saved.');
  const written = JSON.parse(readFileSync(file, 'utf8'));
  expect(written.parallel === 4, `Sentences at once: ${written.parallel}`);
  expect(written.rank === 0.5 && written.memoryMiB === 6144, `Rank and memory: ${written.rank}, ${written.memoryMiB}`);
  expect(written.model === 'm1' && written.voices.length === 2 && written.voices[0].name === 'Alpha', `engine.json holds ${JSON.stringify(written)}`);
  await shot('check-engine');
  await page.locator('#engine-detail button', { hasText: 'Remove this engine' }).click();
  await page.locator('#engine-detail button', { hasText: 'Keep it' }).click();
  expect(existsSync(file), 'The engine went although Remove was declined.');
  const status = await page.locator('#engine-detail .status').innerText();
  expect(/No server is answering/.test(status), `With no server running it reads “${status}”.`);
  return status;
});

await check('voices: an engine that comes with Rhapsode can be copied and then changed', async () => {
  await page.locator('#engine-list button', { hasText: 'Piper' }).click();
  await page.locator('#engine-detail summary', { hasText: 'Settings' }).click();
  expect(await page.locator('#engine-detail fieldset').evaluate((node) => /** @type {HTMLFieldSetElement} */ (node).disabled), 'The built-in engine’s form is open to changes.');
  await page.locator('#engine-detail button', { hasText: 'Make my own copy' }).click();
  await until(() => !(/** @type {HTMLFieldSetElement | null} */ (document.querySelector('#engine-detail fieldset'))?.disabled ?? true));
  expect(existsSync(path.join(CONFIG_DIR, 'engines', 'piper', 'engine.json')), 'No copy was written.');
});

await check('pronunciations: add, hear, save, find, add from another file', async () => {
  await page.click('#lexicon-open-2');
  await page.waitForSelector('#lexicon[open]');
  await page.fill('#lex-from', 'Wronskian');
  await page.fill('#lex-to', 'Ronskian');
  await page.click('#lex-add');
  expect((await page.locator('#lex-rows li input').first().inputValue()) === 'Wronskian', 'The entry is not listed.');
  await page.locator('#lex-rows li button[title="Remove"]').first().click();
  await page.click('#lex-undo');
  expect((await page.locator('#lex-rows li input').first().inputValue()) === 'Wronskian', 'Undo did not bring the entry back.');
  expect((await text('#lex-close')) === 'Discard changes', 'Closing without saving is not called what it is.');
  await page.locator('#lex-rows li button', { hasText: 'Hear' }).first().click();
  await until(() => [...document.querySelectorAll('#lex-rows li button')][0]?.textContent !== 'Speaking', null, 60000);
  expect(await page.locator('#lex-problem').isHidden(), `A problem is shown: ${await page.locator('#lex-problem').innerText()}`);
  await page.click('#lex-save');
  await until(() => document.getElementById('lex-state')?.textContent?.startsWith('Saved.'));
  expect(readFileSync(path.join(CONFIG_DIR, 'lexicon.tsv'), 'utf8').includes('Wronskian\tRonskian'), 'The file does not hold the entry.');
  const other = path.join(out, 'more.tsv');
  writeFileSync(other, 'Wronskian\tRonskian\nEuler\tOiler\n');
  await page.click('.lex-import summary');
  await page.fill('#lex-path', other);
  await page.click('#lex-read');
  await until(() => /1 entry added, 1 already here/.test(document.getElementById('lex-state')?.textContent ?? ''));
  await page.fill('#lex-filter', 'eul');
  expect((await page.locator('#lex-rows li').count()) === 1, 'The filter did not narrow the list.');
  await shot('check-pronunciations');
  await page.fill('#lex-filter', '');
  await page.click('#lex-save');
  await until(() => document.getElementById('lex-state')?.textContent?.startsWith('Saved.'));
  expect((await text('#lex-close')) === 'Close', 'After saving it still offers to discard.');
  await page.click('#lex-close');
  expect(await page.locator('#lexicon').evaluate((d) => !(/** @type {HTMLDialogElement} */ (d).open)), 'The dialog stayed open.');
});

// ───────────────────────────── Videos ─────────────────────────────

await check('videos: the finished list leads back to the file it was made from', async () => {
  await page.click('#nav [data-go="videos"]');
  await page.waitForSelector('#finished tr');
  expect((await page.locator('#videos .where .path').innerText()).length > 0, 'The videos folder is not shown.');
  await shot('check-finished');
  const row = page.locator('#finished tr', { hasText: 'one' }).first();
  await row.locator('button', { hasText: 'Open in studio' }).click();
  await until(() => !document.getElementById('studio')?.hidden && document.getElementById('title')?.textContent === 'One');
});

await check('studio: the engine added in Voices is offered here', async () => {
  const names = await page.locator('#engine option').allInnerTexts();
  expect(names.some((n) => n === 'Check server (not ready)'), `Engines offered: ${names.join(', ')}`);
  return names.join(', ');
});

await check('studio: what could not be read or shown is counted, marked, and gone to in turn', async () => {
  await page.click('#nav [data-go="library"]');
  await page.fill('#query', faulty);
  await until(() => document.querySelector('#files .c-name button')?.textContent?.startsWith('Open '));
  await page.click('#files .c-name button');
  await until(() => !document.getElementById('studio')?.hidden && document.getElementById('title')?.textContent === 'Faulty');
  await previewReady();
  expect((await text('#to-check')) === '2 to check', `The button says “${await text('#to-check')}”.`);
  const marked = await page.locator('#script li.check').allInnerTexts();
  expect(marked.length === 2 && /no spoken reading/.test(marked[0]) && /Figure not found/.test(marked[1]), `Marked: ${JSON.stringify(marked)}`);
  expect(/Line 5 of the file/.test((await page.locator('#script li.check .go').first().getAttribute('title')) ?? ''), 'The place in the file is not given.');
  await shot('check-to-check');
  const at = () => page.locator('#script li.here').first().innerText();
  await page.click('#to-check');
  await until(() => document.querySelector('#script li.here')?.classList.contains('check'));
  const first = await at();
  await page.click('#to-check');
  await until((was) => { const li = /** @type {HTMLElement | null} */ (document.querySelector('#script li.here')); return li?.classList.contains('check') && li.innerText !== was; }, first);
  const second = await at();
  await page.click('#to-check');
  await until((was) => /** @type {HTMLElement | null} */ (document.querySelector('#script li.here'))?.innerText === was, first);
  return `${first.replace(/\s+/g, ' ')}; ${second.replace(/\s+/g, ' ')}`;
});

await check('studio: in a new window with nothing open, Studio opens the document opened last', async () => {
  // Nothing may be waiting to be made, or the page would ask before it is left.
  await jobsQuiet();
  await page.goto(`${server.url}/ui/`);
  await until(() => document.querySelectorAll('#files tr').length > 0, null, 30000);
  await page.click('#nav [data-go="studio"]');
  await until(() => !document.getElementById('studio')?.hidden && document.getElementById('title')?.textContent === 'Faulty');
});

console.log(`\n${passed} passed, ${failed.length} failed.${noise.length ? `\nErrors the page reported:\n  ${[...new Set(noise)].join('\n  ')}` : ' The page reported no errors.'}`);
await browser.close();
await server.close();
process.exit(failed.length ? 1 : 0);

// @ts-check
/** The videos folder as the studio lists it: each finished file leads back to the file it was made from. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

// Settings and a work folder for this run only, so the records written here never reach the user's.
const cache = process.env.RHAPSODE_CACHE ?? path.join(homedir(), '.cache', 'rhapsode');
mkdirSync(cache, { recursive: true });
const scratch = mkdtempSync(path.join(cache, 'test-library-'));
process.env.RHAPSODE_CONFIG = path.join(scratch, 'config');
process.env.RHAPSODE_CACHE = path.join(scratch, 'work');
const videos = path.join(scratch, 'videos');
const notes = path.join(scratch, 'notes');
mkdirSync(process.env.RHAPSODE_CONFIG, { recursive: true });
mkdirSync(notes, { recursive: true });
writeFileSync(path.join(process.env.RHAPSODE_CONFIG, 'config.json'), JSON.stringify({ outputDir: videos }));
const { finished } = await import('../src/server/library.js');

/** A document in the work folder: its source file, and the record of the video it made last. */
function doc(key, name, lastFolder) {
  const dir = path.join(scratch, 'work', 'docs', key);
  const source = path.join(notes, `${name}.md`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(source, `# ${name}\n`);
  writeFileSync(path.join(dir, 'doc.json'), JSON.stringify({ source: { path: source } }));
  if (lastFolder) writeFileSync(path.join(dir, 'render.json'), JSON.stringify({ folder: lastFolder, source, title: path.basename(lastFolder) }));
  return source;
}

/** A folder of the videos folder that holds a video, marked with a document's key when one is given. */
function made(name, mark) {
  const dir = path.join(videos, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${name}.mp4`), '');
  if (mark) writeFileSync(path.join(dir, '.rhapsode-source'), mark);
}

test('every finished video leads back to its file, not only the latest one of each document', () => {
  // Made before folders were marked; the same document's latest video went to a folder of the same name elsewhere.
  const overview = doc('overview-0123456789', 'overview', path.join(videos, 'Comparisons', 'The overview'));
  made('The overview');
  // Marked when it was made; the document's record has been replaced since.
  const second = doc('second-0123456789', 'second', path.join(videos, 'Elsewhere', 'Second, again'));
  made('Second', 'second-0123456789');
  made('Second — Silent draft', 'second-0123456789-draft');
  // Two documents' latest videos share a folder name, so an unmarked folder of that name could be either.
  doc('a-0123456789', 'a', path.join(videos, 'One place', 'Shared'));
  doc('b-0123456789', 'b', path.join(videos, 'Another place', 'Shared'));
  made('Shared');
  // A folder that no document can be found for, and one whose mark is not a document's key.
  made('Stray');
  made('Odd', '../../somewhere');

  const by = Object.fromEntries(finished().list.map((f) => [path.basename(f.folder), f.source]));
  assert.equal(by['The overview'], overview);
  assert.equal(by['Second'], second);
  assert.equal(by['Second — Silent draft'], second);
  assert.equal(by['Shared'], null);
  assert.equal(by['Stray'], null);
  assert.equal(by['Odd'], null);
});

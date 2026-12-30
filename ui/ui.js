// @ts-check
/**
 * The studio's entry. Each part of the interface is a module that looks after one thing:
 *
 *   base.js      what they share: the server, settings, engines, jobs, moving between views
 *   library.js   choosing files: recent ones, the list, browsing folders, several at once
 *   studio.js    one document: preview, transport, voice, and the settings beside it
 *   script.js    the document as it will be said: chapters, sentences, rewording, leaving out
 *   score.js     the document drawn as time: chapters, blocks, what is spoken already, zoom
 *   voices.js    the voice engines and the graphics cards: hear, compare, choose, add, change
 *   videos.js    the queue and what has been made
 *   lexicon.js   pronunciations
 *   commands.js  one box to find a file or do anything (Ctrl K)
 *
 * The address says which view is shown: #voices, #videos, or the path of a Markdown file.
 */
import { loadEngines, loadJobs, loadSettings, show } from './base.js';
import './library.js';
import { openDocument, openLast } from './studio.js';
import './voices.js';
import './videos.js';
import './lexicon.js';
import './commands.js';

await loadSettings();
await Promise.all([loadEngines(), loadJobs()]);

const asked = decodeURIComponent(location.hash.slice(1));
if (asked === 'voices' || asked === 'videos') show(asked);
else if (asked === 'studio') await openLast();
else if (asked) await openDocument(asked);
else show('library');

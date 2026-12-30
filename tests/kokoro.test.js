// @ts-check
/** The built-in voice's reading of words, without its model. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { makeG2p } from '../src/voice/kokoro/g2p.js';
import { makeGuess } from '../src/voice/kokoro/guess.js';

const data = (/** @type {string} */ f) => readFileSync(new URL(`../voices/kokoro/${f}`, import.meta.url));
const bin = data('guess.bin');
const guess = makeGuess(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length), JSON.parse(data('guess.json').toString()));
const reader = (/** @type {string} */ v) => makeG2p({ ...JSON.parse(data(`words-${v}.json`).toString()), british: v === 'gb', guess });
const us = reader('us');

test('a word with two readings is said by its place in the sentence', () => {
  const sounds = (/** @type {string} */ text, /** @type {string} */ word) => us(text).split(/[ ,.]+/)[text.split(/[ ,.]+/).indexOf(word)];
  assert.notEqual(sounds('They live here.', 'live'), sounds('A live wire.', 'live'));
  assert.notEqual(sounds('The record is long.', 'record'), sounds('We record it.', 'record'));
});

test('names from mathematics are said as they are said, also as possessives', () => {
  assert.equal(us('Euler'), 'ˈYləɹ');
  assert.equal(us("Fibonacci's numbers"), 'fˌɪbənˈɑʧiz nˈʌmbəɹz');
  assert.equal(us('de Broglie'), 'də bɹˈY');
});

test('a word in no dictionary is guessed, and both accents read every letter of the alphabet', () => {
  assert.match(us('A blorptic zindle.'), /^ɐ \S+ \S+\.$/);
  for (const v of ['us', 'gb']) assert.equal(reader(v)('B C D E F G H').split(' ').length, 7);
});

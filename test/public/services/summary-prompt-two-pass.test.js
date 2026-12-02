import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TWO_PASS_WORD_THRESHOLD,
  buildExtractFactsMessages,
  cleanFacts,
  needsTwoPass
} from '../../../public/services/summary-prompt-minimal.js';

const words = (n) => Array.from({ length: n }, () => 'word').join(' ');

test('two passes start above 60 words and not at 60', () => {
  assert.equal(TWO_PASS_WORD_THRESHOLD, 60);
  assert.equal(needsTwoPass(words(60)), false);
  assert.equal(needsTwoPass(words(61)), true);
  assert.equal(needsTwoPass(''), false);
  assert.equal(needsTwoPass(undefined), false);
});

test('the fact extraction request asks only for the facts and carries the text as the user turn', () => {
  const messages = buildExtractFactsMessages('  Brother Lee will speak on Alma 34.  ');
  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, 'system');
  assert.match(messages[0].content, /names of people, numbers, times, dates, hymn numbers, scripture references/);
  assert.match(messages[0].content, /NONE/);
  assert.equal(messages[1].content, 'Brother Lee will speak on Alma 34.');
});

test('the facts list is cleaned of bullets and numbering, and NONE means no list', () => {
  assert.equal(cleanFacts('- Alma 34:9\n* Brother Lee\n1. Hymn 169\n\n'), 'Alma 34:9\nBrother Lee\nHymn 169');
  assert.equal(cleanFacts('NONE'), '');
  assert.equal(cleanFacts('none.'), '');
  assert.equal(cleanFacts(''), '');
  assert.equal(cleanFacts(undefined), '');
});

test('a runaway facts list is cut to a bounded size', () => {
  const many = Array.from({ length: 40 }, (_, i) => `fact ${i}`).join('\n');
  assert.equal(cleanFacts(many).split('\n').length, 12);
  assert.ok(cleanFacts('x'.repeat(5000)).length <= 700);
});

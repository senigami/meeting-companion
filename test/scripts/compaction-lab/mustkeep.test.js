import test from 'node:test';
import assert from 'node:assert/strict';
import { extractMustKeep, normalizeNumberWords, tokenPresent } from '../../../scripts/compaction-lab/lib/mustkeep.js';

test('normalizeNumberWords turns number words into digits and times', () => {
  assert.equal(normalizeNumberWords('hymn two hundred fourteen'), 'hymn 214');
  assert.equal(normalizeNumberWords('twenty-one people'), '21 people');
  assert.equal(normalizeNumberWords('fourteen'), '14');
  assert.equal(normalizeNumberWords('at two thirty'), 'at 2:30');
  assert.equal(normalizeNumberWords('one hundred and five'), '105');
});

test('normalizeNumberWords converts through trailing punctuation and keeps comma-separated numbers apart', () => {
  assert.equal(normalizeNumberWords('hymn three hundred one, and more'), 'hymn 301, and more');
  assert.equal(normalizeNumberWords('twelve, fourteen'), '12, 14');
});

test('normalizeNumberWords leaves a lone small number word alone', () => {
  assert.equal(normalizeNumberWords('one of the three'), 'one of the three');
});

test('extractMustKeep finds each kind once and does not double count spans', () => {
  const kinds = (text) => extractMustKeep(text).map((t) => `${t.kind}:${t.norm}`);
  assert.deepEqual(kinds('Read John 14:26-27'), ['scripture:john 14:26-27']);
  assert.deepEqual(kinds('at 9:00 a.m. on March 5th'), ['time:9:00', 'date:mar 5']);
  assert.deepEqual(kinds('Sister Ellsworth will offer the benediction'), ['assignment:benediction', 'name:ellsworth']);
  assert.deepEqual(kinds('hymn 214 and 31 people'), ['hymn:214', 'number:31']);
});

test('extractMustKeep reads number words in speech', () => {
  const kinds = extractMustKeep('Hymn two hundred fourteen at two thirty p.m.').map((t) => t.kind);
  assert.deepEqual(kinds, ['time', 'hymn']);
});

test('tokenPresent is case-insensitive and tolerant of Hymn 214 versus 214', () => {
  const [hymn] = extractMustKeep('Hymn 214');
  assert.equal(tokenPresent(hymn, 'We sing 214 today'), true);
  assert.equal(tokenPresent(hymn, 'We sing 2140 today'), false);
  const [name] = extractMustKeep('Brother Hale');
  assert.equal(tokenPresent(name, 'HALE spoke'), true);
  assert.equal(tokenPresent(name, 'Hales spoke'), false);
});

test('tokenPresent matches a time across spellings', () => {
  const [time] = extractMustKeep('at 3:00 p.m.');
  assert.equal(tokenPresent(time, 'meet at 3 pm'), true);
  assert.equal(tokenPresent(time, 'meet at three'), false);
  const [half] = extractMustKeep('at 2:30');
  assert.equal(tokenPresent(half, 'at two thirty'), true);
});

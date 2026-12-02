import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCorpus, normalizeCase, validateCase } from '../../../scripts/compaction-lab/lib/corpus.js';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/corpus-3-cases.json');

test('loads the recorded-corpus shape (top-level array) and keeps actualOutput', async () => {
  const { cases } = await loadCorpus(FIXTURE);
  assert.equal(cases.length, 3);
  assert.equal(cases[0].actualOutput.startsWith('The Lord cares'), true);
  assert.equal(cases[0].maxWords, 14);
  assert.equal(cases[0].level, 'condense');
  assert.equal(cases[1].level, 'condense');
  assert.equal(cases[2].level, 'brief');
  assert.deepEqual(cases[0].tags, ['dense', 'clean']);
});

test('pairs prevInputs with the newest priorCards and keeps every card for dedupe', () => {
  const c = normalizeCase({ id: 'x', input: 'hi', priorCards: ['a', 'b', 'c'], prevInputs: ['two', 'three'] });
  assert.deepEqual(c.priorTurns, [{ spoken: 'two', shown: 'b' }, { spoken: 'three', shown: 'c' }]);
  assert.deepEqual(c.priorCards, ['a', 'b', 'c']);
});

test('accepts {cases: []} and explicit priorTurns, and defaults the optional fields', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'lab-corpus-'));
  const file = path.join(dir, 'c.json');
  await writeFile(file, JSON.stringify({ version: 1, cases: [{ id: 'y', input: 'hello there', priorTurns: [{ spoken: 's', shown: 't' }] }] }));
  const { cases } = await loadCorpus(file);
  assert.deepEqual(cases[0].priorTurns, [{ spoken: 's', shown: 't' }]);
  assert.equal(cases[0].mode, 'speaker');
  assert.equal(cases[0].language, 'en');
  assert.equal(cases[0].maxWords, 11);
});

test('validateCase and loadCorpus reject empty input and repeated ids', async () => {
  assert.deepEqual(validateCase(normalizeCase({ id: 'z', input: '  ' })), ['empty input']);
  const dir = await mkdtemp(path.join(tmpdir(), 'lab-corpus-'));
  const file = path.join(dir, 'dup.json');
  await writeFile(file, JSON.stringify([{ id: 'a', input: 'x' }, { id: 'a', input: 'y' }]));
  await assert.rejects(loadCorpus(file), /repeats case id a/);
});

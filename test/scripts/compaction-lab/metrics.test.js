import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregate, compressionRatio, mustKeepRetention, percentile, ungroundedContentWords, ungroundedEntities, wordCount
} from '../../../scripts/compaction-lab/lib/metrics.js';

test('wordCount and compressionRatio', () => {
  assert.equal(wordCount('  a b  c '), 3);
  assert.equal(compressionRatio('a b c d', 'a b'), 0.5);
  assert.equal(compressionRatio('', 'a'), null);
});

test('mustKeepRetention lists what the card dropped', () => {
  const r = mustKeepRetention('Hymn 214 at 3:00 p.m. with 31 people', 'Hymn 214 with 31 people');
  assert.equal(r.total, 3);
  assert.equal(r.kept, 2);
  assert.deepEqual(r.missing.map((m) => m.kind), ['time']);
  assert.equal(r.rate, 2 / 3);
  assert.equal(mustKeepRetention('no facts here', 'x').rate, null);
});

test('mustKeepRetention extra tokens only count when the input has them', () => {
  assert.equal(mustKeepRetention('Nephi spoke', 'He spoke', { extra: ['Nephi'] }).total, 1);
  assert.equal(mustKeepRetention('He spoke', 'He spoke', { extra: ['Nephi'] }).total, 0);
});

test('ungroundedEntities flags a new name or number but not a sentence-start capital', () => {
  assert.deepEqual(ungroundedEntities('he gave 5 loaves to Peter', 'Peter got 5 loaves from Sarah. He got 7.').entities, ['Sarah', '7']);
  assert.deepEqual(ungroundedEntities('five loaves', 'Five loaves.').entities, []);
});

test('ungroundedContentWords is a rate over card content words', () => {
  const r = ungroundedContentWords('the lord cares about his children', 'The Lord loves children');
  assert.deepEqual(r.words, ['loves']);
  assert.equal(r.rate, 1 / 3);
});

test('percentile interpolates and ignores non-numbers', () => {
  assert.equal(percentile([1, 2, 3, 4], 50), 2.5);
  assert.equal(percentile([], 50), null);
  assert.equal(percentile([5, null, 1], 100), 5);
});

test('aggregate groups by variant and model and counts errors apart from empty cards', () => {
  const row = (over) => ({
    variantId: 'live', provider: 'openai', model: 'gpt-4o-mini', card: 'x', failed: false, notes: undefined, calls: [{}],
    metrics: { ratio: 0.5, mustKeep: { total: 2, kept: 1, rate: 0.5 }, ungroundedEntities: [], ungroundedWordsRate: 0, latencyMsTotal: 100, inputTokens: 10, outputTokens: 5, costUsd: null },
    ...over
  });
  const agg = aggregate([row({}), row({ card: '' }), row({ failed: true, card: '' })]);
  const a = agg['live | openai:gpt-4o-mini'];
  assert.equal(a.rows, 3);
  assert.equal(a.errorRate, 1 / 3);
  assert.equal(a.emptyRate, 1 / 2);
  assert.equal(a.mustKeepMicro, 0.5);
  assert.equal(a.parseFailRate, null);
});

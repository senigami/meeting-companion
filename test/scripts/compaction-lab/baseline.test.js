import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { analyzePairs, collectPairs, main } from '../../../scripts/compaction-lab/baseline-from-recordings.js';

const summary = (sent, returned, extra = {}) => JSON.stringify({ t: 'summary', at: '2026-09-20T10:00:00Z', mode: 'speaker', ok: true, sent, returned, ...extra });

test('analyzePairs scores retention by kind, counts empties apart, and ranks worst misses', () => {
  const result = analyzePairs([
    { sent: 'Hymn 214 at 3:00 p.m.', returned: 'Hymn 214.' },
    { sent: 'Hymn 301 with 31 people', returned: 'Hymn 301 and 31 people' },
    { sent: 'something', returned: '' },
    { sent: 'He gave 5 loaves to Peter', returned: 'Sarah got 7 loaves' }
  ]);
  assert.equal(result.scored, 3);
  assert.equal(result.emptyReturned, 1);
  assert.deepEqual(result.byKind.hymn, { total: 2, kept: 2 });
  assert.deepEqual(result.byKind.time, { total: 1, kept: 0 });
  assert.deepEqual(result.byKind.number, { total: 2, kept: 1 });
  assert.equal(result.withEntity, 1);
  assert.equal(result.worst[0].missing.length >= 1, true);
});

test('main walks ndjson files, tolerates a torn last line, and writes the worst misses', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'lab-rec-'));
  const out = await mkdtemp(path.join(tmpdir(), 'lab-base-'));
  await writeFile(path.join(dir, 'a.ndjson'), [
    JSON.stringify({ t: 'header' }),
    summary('Hymn 214 at 3:00 p.m.', 'Hymn 214.'),
    summary('failed one', 'x', { ok: false }),
    '{"t":"summary","sent'
  ].join('\n'));
  await writeFile(path.join(dir, 'notes.txt'), 'ignored');
  const found = await collectPairs(dir);
  assert.equal(found.files, 1);
  assert.equal(found.pairs.length, 1);
  assert.equal(found.unparseable, 1);

  const lines = [];
  await main(['--recordings', dir, '--out', out], (l) => lines.push(l));
  assert.match(lines.join('\n'), /time\s+0\.0%\s+\(0\/1\)/);
  assert.equal(lines.join('\n').includes('Hymn 214'), false);
  const worst = JSON.parse(await readFile(path.join(out, 'worst-misses.json'), 'utf8'));
  assert.equal(worst.length, 1);
  assert.equal(worst[0].missing[0].kind, 'time');
});

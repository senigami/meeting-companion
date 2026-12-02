import test from 'node:test';
import assert from 'node:assert/strict';

import { buildSessionReviewHtml } from '../../server/session-review.js';
import { summarizeRecording } from '../../scripts/lib/recording-summary.js';
import {
  buildCardHoldEditRecord,
  buildCardRejectRecord,
  buildCardRejectUndoRecord,
  buildChunkEditRecord,
  buildChunkRemoveRecord,
  buildOutputConnectionRecord,
  replayCardWall
} from '../../public/services/session-recording.js';

const at = Date.UTC(2026, 11, 1, 9, 0, 0);
const newRecords = () => [
  buildCardRejectRecord({ at, text: 'Rejected.', via: 'reject' }),
  buildCardRejectUndoRecord({ at, text: 'Rejected.' }),
  buildCardHoldEditRecord({ at, before: 'a', after: 'b' }),
  buildChunkRemoveRecord({ at, chunkAt: 1, text: 'x', via: 'remove' }),
  buildChunkEditRecord({ at, chunkAt: 1, before: 'x', after: 'y' }),
  buildOutputConnectionRecord({ at, connected: true }),
  buildOutputConnectionRecord({ at, connected: false })
];

test('the recording readers do not throw on any of the new record types', () => {
  const records = [{ t: 'header', at: '2026-12-01T09:00:00.000Z' }, ...newRecords()];
  assert.doesNotThrow(() => summarizeRecording(records));
  assert.doesNotThrow(() => buildSessionReviewHtml('s', records.map((r) => JSON.stringify(r)).join('\n')));
  assert.deepEqual(replayCardWall(records), []);
});

test('the output connection records are named for what happened', () => {
  assert.equal(buildOutputConnectionRecord({ at, connected: true }).t, 'output-connect');
  assert.equal(buildOutputConnectionRecord({ at, connected: false }).t, 'output-disconnect');
});

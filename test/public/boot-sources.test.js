import test from 'node:test';
import assert from 'node:assert/strict';

import { droppedSources, restorableSource } from '../../public/controller/start-app.js';

function withStorage(values, callback) {
  const original = global.localStorage;
  global.localStorage = {
    getItem: (key) => (key in values ? values[key] : null),
    removeItem: (key) => { delete values[key]; }
  };
  droppedSources.length = 0;
  try {
    return callback();
  } finally {
    global.localStorage = original;
    droppedSources.length = 0;
  }
}

test('a stored Demo or Replay source is not restored at boot, and the stale value is dropped', () => {
  const values = { transcriptionSource: 'demo', summarizationSource: 'demo' };
  withStorage(values, () => {
    assert.equal(restorableSource('transcriptionSource', ['demo', 'replay'], 'browser'), 'browser');
    assert.equal(restorableSource('summarizationSource', ['demo'], 'openai'), 'openai');
    assert.deepEqual(droppedSources, ['demo', 'demo']);
    assert.deepEqual(values, {}, 'so the notice shows once');
  });
  withStorage({ transcriptionSource: 'replay' }, () => {
    assert.equal(restorableSource('transcriptionSource', ['demo', 'replay'], 'browser'), 'browser');
  });
});

test('a real stored source is restored, and nothing stored falls back to the default', () => {
  withStorage({ transcriptionSource: 'openai' }, () => {
    assert.equal(restorableSource('transcriptionSource', ['demo', 'replay'], 'browser'), 'openai');
    assert.equal(restorableSource('summarizationSource', ['demo'], 'openai'), 'openai');
    assert.deepEqual(droppedSources, []);
  });
});

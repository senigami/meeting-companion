import test from 'node:test';
import assert from 'node:assert/strict';

import { PRACTICE_CARDS, READING_PACE_CARDS } from '../../../public/services/reading-pace-cards.js';

// The pace measurement is only comparable across runs if every run is the same length (#92), so the
// counts are pinned here rather than derived from the deck in the page test.
test('the reading-pace run is 2 practice cards and 8 real cards', () => {
  assert.equal(PRACTICE_CARDS.length, 2);
  assert.equal(READING_PACE_CARDS.length, 8);
});

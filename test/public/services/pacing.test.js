import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PRAYER_INTERVAL_DEFAULT_SECONDS,
  clampPrayerIntervalSeconds,
  clampSpeedOverrideSeconds,
  pacingFor,
  wordsForInterval
} from '../../../public/services/pacing.js';
import { MIN_PROMPT_WORDS, USABLE_CARD_WORDS_FLOOR } from '../../../public/services/reading-pace.js';
import { SUMMARY_MAX_WORDS, MAX_WORDS_MAX } from '../../../public/services/summary-prompt.js';

test('a shorter interval never gives a longer card, and a much shorter one gives a shorter card', () => {
  for (const wpm of [30, 45, 60, 90]) {
    let previous = 0;
    for (let seconds = 2; seconds <= 30; seconds += 1) {
      const words = wordsForInterval(wpm, seconds);
      assert.ok(words >= previous, `${wpm} wpm at ${seconds}s gave ${words}, less than the shorter interval's ${previous}`);
      previous = words;
    }
  }
  assert.ok(wordsForInterval(60, 8) < wordsForInterval(60, 14));
});

test('words are pace times interval, clamped between the prompt floor and the card ceiling', () => {
  assert.equal(wordsForInterval(60, 10), 10);
  assert.equal(wordsForInterval(30, 2), MIN_PROMPT_WORDS);
  assert.equal(wordsForInterval(300, 30), SUMMARY_MAX_WORDS);
  assert.equal(wordsForInterval(0, 20), MIN_PROMPT_WORDS);
  assert.equal(wordsForInterval(undefined, 20), MIN_PROMPT_WORDS);
});

test('auto passes through the reading-pace interval and the operator\'s words per card', () => {
  const pacing = pacingFor({ mode: 'speaker', medianWpm: 30, autoIntervalSeconds: 28, autoWords: 14 });
  assert.deepEqual(pacing, { intervalSeconds: 28, maxWords: 14, source: 'auto' });
});

test('a hand-set interval drives both the interval and the word limit, in every mode but prayer', () => {
  for (const mode of ['speaker', 'information', 'song']) {
    const pacing = pacingFor({ mode, medianWpm: 60, speedOverrideSeconds: 10, autoIntervalSeconds: 28, autoWords: 14 });
    assert.deepEqual(pacing, { intervalSeconds: 10, maxWords: 10, source: 'override' });
  }
});

test('prayer uses its own interval and a shorter word limit than the same reader gets in auto', () => {
  const auto = pacingFor({ mode: 'speaker', medianWpm: 60, autoIntervalSeconds: 20, autoWords: 20 });
  const prayer = pacingFor({ mode: 'prayer', medianWpm: 60, autoIntervalSeconds: 20, autoWords: 14 });
  assert.equal(prayer.source, 'prayer');
  assert.equal(prayer.intervalSeconds, PRAYER_INTERVAL_DEFAULT_SECONDS);
  assert.ok(prayer.maxWords < auto.maxWords);
});

test('prayer speed defaults to 14 seconds, and a saved value still wins', () => {
  assert.equal(PRAYER_INTERVAL_DEFAULT_SECONDS, 14);
  assert.equal(clampPrayerIntervalSeconds(undefined), 14);
  assert.equal(clampPrayerIntervalSeconds('8'), 8);
});

test('prayer ignores the main slider and follows its own, within 5 to 20 seconds', () => {
  const withOverride = pacingFor({ mode: 'prayer', medianWpm: 60, speedOverrideSeconds: 25, prayerIntervalSeconds: 6 });
  assert.equal(withOverride.intervalSeconds, 6);
  assert.equal(clampPrayerIntervalSeconds(1), 5);
  assert.equal(clampPrayerIntervalSeconds(99), 20);
  assert.equal(clampPrayerIntervalSeconds('12'), 12);
  assert.equal(clampPrayerIntervalSeconds('nope'), PRAYER_INTERVAL_DEFAULT_SECONDS);
  assert.equal(clampPrayerIntervalSeconds(null), PRAYER_INTERVAL_DEFAULT_SECONDS);
});

test('the speed override clamps to the slider range, and anything unusable means Auto', () => {
  assert.equal(clampSpeedOverrideSeconds(null), null);
  assert.equal(clampSpeedOverrideSeconds(undefined), null);
  assert.equal(clampSpeedOverrideSeconds(''), null);
  assert.equal(clampSpeedOverrideSeconds('abc'), null);
  assert.equal(clampSpeedOverrideSeconds(1), 2);
  assert.equal(clampSpeedOverrideSeconds(99), 30);
  assert.equal(clampSpeedOverrideSeconds('12.4'), 12);
});

test('clearing the override returns to the auto values', () => {
  const base = { mode: 'speaker', medianWpm: 60, autoIntervalSeconds: 20, autoWords: 14 };
  assert.equal(pacingFor({ ...base, speedOverrideSeconds: 8 }).source, 'override');
  assert.deepEqual(pacingFor({ ...base, speedOverrideSeconds: null }), { intervalSeconds: 20, maxWords: 14, source: 'auto' });
});

test('explicit words are held to the words-per-card slider range, and a non-number falls back to the derived words', () => {
  const base = { mode: 'speaker', medianWpm: 60, speedOverrideSeconds: 10, autoIntervalSeconds: 28, autoWords: 14 };
  assert.equal(pacingFor({ ...base, explicitWords: 0 }).maxWords, USABLE_CARD_WORDS_FLOOR);
  assert.equal(pacingFor({ ...base, explicitWords: -5 }).maxWords, USABLE_CARD_WORDS_FLOOR);
  assert.equal(pacingFor({ ...base, explicitWords: 1e9 }).maxWords, MAX_WORDS_MAX);
  assert.equal(pacingFor({ ...base, explicitWords: 17 }).maxWords, 17);
  const derived = wordsForInterval(60, 10);
  assert.equal(pacingFor({ ...base, explicitWords: NaN }).maxWords, derived);
  assert.equal(pacingFor({ ...base, explicitWords: Infinity }).maxWords, derived);
});

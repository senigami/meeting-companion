// The one place that decides how often a card goes out and how many words it may hold. The two move
// together: a shorter interval always means a shorter card, because the reader can only get through
// so many words before the next one replaces it. This is the #56 arithmetic (seconds = words / pace)
// turned the other way round; there is no second pace model here.
import { SUMMARY_MAX_WORDS, MAX_WORDS_MAX } from './summary-prompt.js';
import {
  SUMMARY_INTERVAL_MIN_SECONDS,
  SUMMARY_INTERVAL_MAX_SECONDS
} from './view-settings.js';
import { MIN_PROMPT_WORDS, USABLE_CARD_WORDS_FLOOR } from './reading-pace.js';

export const PRAYER_INTERVAL_DEFAULT_SECONDS = 14;
export const PRAYER_INTERVAL_MIN_SECONDS = 5;
export const PRAYER_INTERVAL_MAX_SECONDS = 20;

// The existing derivation has no extra margin on top of pace times interval, so the factor is 1.
// Named so a future load decision (Ansel's) has one place to change.
export const READING_LOAD_FACTOR = 1;

export function clampPrayerIntervalSeconds(value, fallback = PRAYER_INTERVAL_DEFAULT_SECONDS) {
  const numeric = Number(value);
  if (value === null || value === '' || !Number.isFinite(numeric)) return fallback;
  return Math.min(PRAYER_INTERVAL_MAX_SECONDS, Math.max(PRAYER_INTERVAL_MIN_SECONDS, Math.round(numeric)));
}

// null is Auto (follow the reading pace). Anything that is not a usable number means Auto too, so a
// hand-edited or stale stored value can never pin the interval to nonsense.
export function clampSpeedOverrideSeconds(value) {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Math.min(SUMMARY_INTERVAL_MAX_SECONDS, Math.max(SUMMARY_INTERVAL_MIN_SECONDS, Math.round(numeric)));
}

export function wordsForInterval(medianWpm, intervalSeconds, { floor = MIN_PROMPT_WORDS, ceiling = SUMMARY_MAX_WORDS } = {}) {
  const wordsPerSecond = (Number(medianWpm) > 0 ? Number(medianWpm) : 0) / 60;
  const raw = Math.round(wordsPerSecond * intervalSeconds * READING_LOAD_FACTOR);
  return Math.min(ceiling, Math.max(floor, raw));
}

// source says which rule decided, so the board can tell the operator the truth about it.
//   prayer   -> its own interval and the words that interval allows
//   override -> the operator moved the update slider; words follow it
//   auto     -> the reading-pace interval and the words per card the operator chose
export function pacingFor({
  mode,
  medianWpm,
  speedOverrideSeconds = null,
  prayerIntervalSeconds = PRAYER_INTERVAL_DEFAULT_SECONDS,
  autoIntervalSeconds,
  autoWords,
  // When the operator has unlocked words from speed, the words they chose win over the derived ones,
  // held to the range the words-per-card slider allows; a non-finite value falls back to the derived words.
  explicitWords = null
} = {}) {
  if (mode === 'prayer') {
    const intervalSeconds = clampPrayerIntervalSeconds(prayerIntervalSeconds);
    return { intervalSeconds, maxWords: wordsForInterval(medianWpm, intervalSeconds), source: 'prayer' };
  }
  const override = clampSpeedOverrideSeconds(speedOverrideSeconds);
  if (override !== null) {
    const maxWords = Number.isFinite(explicitWords) ? Math.min(MAX_WORDS_MAX, Math.max(USABLE_CARD_WORDS_FLOOR, Math.round(explicitWords))) : wordsForInterval(medianWpm, override);
    return { intervalSeconds: override, maxWords, source: 'override' };
  }
  return { intervalSeconds: autoIntervalSeconds, maxWords: autoWords, source: 'auto' };
}

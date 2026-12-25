import test from 'node:test';
import assert from 'node:assert/strict';

import { buildSimpleSystemPrompt } from '../../../public/services/summary-prompt-simple.js';
import {
  buildMinimalSummarizeMessages,
  computeSummaryPromptHash,
  languageRule
} from '../../../public/services/summary-prompt-minimal.js';
import { clampSummaryStyle, DEFAULT_SUMMARY_STYLE, summaryStyleOptions } from '../../../public/services/view-settings.js';

const words = (n) => Array.from({ length: n }, () => 'word').join(' ');

test('the simple prompt gives the meeting context, the word limit and the keep clause', () => {
  const prompt = buildSimpleSystemPrompt({ maxWords: 9 });
  assert.match(prompt, /The Church of Jesus Christ of Latter-day Saints/);
  assert.match(prompt, /Compress the text to about 9 words/);
  assert.match(prompt, /must appear in your result exactly as said/);
  assert.match(prompt, /scripture reference/);
});

test('the simple prompt has none of the standard reader rules', () => {
  const prompt = buildSimpleSystemPrompt({ maxWords: 12, languageText: languageRule('en') });
  assert.doesNotMatch(prompt, /third person/i);
  assert.doesNotMatch(prompt, /\binspirational\b/i);
  assert.doesNotMatch(prompt, /ASL/);
  assert.doesNotMatch(prompt, /8 year old/);
});

test('the simple prompt still carries the English-only or translate rule', () => {
  const english = buildSimpleSystemPrompt({ maxWords: 12, languageText: languageRule('en') });
  assert.match(english, /Respond only in English/);
  const auto = buildSimpleSystemPrompt({ maxWords: 12, languageText: languageRule('auto') });
  assert.match(auto, /translate the meaning into English/);
});

test('an unusable word limit falls back to a sensible default', () => {
  assert.match(buildSimpleSystemPrompt({ maxWords: Number.NaN }), /about 14 words/);
  assert.match(buildSimpleSystemPrompt({}), /about 14 words/);
});

test('the simple style sends the simple system message with the bucket word limit, and the text as the user turn', () => {
  const messages = buildMinimalSummarizeMessages({
    recentTranscript: 'The bishop announced the sacrament hymn is number 169.',
    mode: 'speaker',
    maxWords: 11,
    style: 'simple'
  });
  assert.equal(messages.length, 2);
  assert.match(messages[0].content, /Compress the text to about 11 words/);
  assert.equal(messages[1].content, 'The bishop announced the sacrament hymn is number 169.');
});

test('the standard style is unchanged and is the default', () => {
  const implicit = buildMinimalSummarizeMessages({ recentTranscript: 'hello there friends', mode: 'speaker', maxWords: 12 });
  const explicit = buildMinimalSummarizeMessages({ recentTranscript: 'hello there friends', mode: 'speaker', maxWords: 12, style: 'standard' });
  assert.deepEqual(implicit, explicit);
  assert.match(implicit[0].content, /Write in the third person/);
  assert.equal(computeSummaryPromptHash(), 'e239501f');
});

test('an unknown style falls back to standard rules in the builder and in the clamp', () => {
  assert.deepEqual(summaryStyleOptions, ['standard', 'simple']);
  assert.equal(clampSummaryStyle('simple'), 'simple');
  assert.equal(clampSummaryStyle('weird'), 'standard');
  assert.equal(clampSummaryStyle(undefined), 'standard');
  assert.equal(DEFAULT_SUMMARY_STYLE, 'simple', 'a profile with no saved choice starts on simple');
  assert.equal(clampSummaryStyle(null, DEFAULT_SUMMARY_STYLE), 'simple');
  assert.equal(clampSummaryStyle('standard', DEFAULT_SUMMARY_STYLE), 'standard', 'a saved standard still wins');
  const messages = buildMinimalSummarizeMessages({ recentTranscript: 'a b c', style: 'weird', maxWords: 12 });
  assert.match(messages[0].content, /Write in the third person/);
});

test('the prompt hash differs between styles and is stable within one', () => {
  const standard = computeSummaryPromptHash('standard');
  const simple = computeSummaryPromptHash('simple');
  assert.notEqual(standard, simple);
  assert.match(simple, /^[0-9a-f]{8}$/);
  assert.equal(computeSummaryPromptHash('simple'), simple);
  assert.equal(computeSummaryPromptHash(), standard);
});

test('the in-prompt two-step clause is not in the live request at any length', () => {
  for (const n of [1, 30, 31, 60, 61, 200]) {
    for (const style of ['standard', 'simple']) {
      const messages = buildMinimalSummarizeMessages({ recentTranscript: words(n), mode: 'speaker', maxWords: 10, style });
      assert.doesNotMatch(messages[0].content, /two internal steps/i, `${style} at ${n} words`);
      assert.equal(messages[1].content, words(n));
    }
  }
});

test('a facts list is added to either style and replaces the two-step clause', () => {
  for (const style of ['standard', 'simple']) {
    const messages = buildMinimalSummarizeMessages({
      recentTranscript: words(80),
      mode: 'speaker',
      maxWords: 12,
      style,
      keepFacts: 'Alma 34:9\nSister Reyes'
    });
    assert.match(messages[0].content, /Facts from the text that must survive, copied as said:\nAlma 34:9\nSister Reyes/, style);
    assert.doesNotMatch(messages[0].content, /two internal steps/i, style);
  }
});

test('without a facts list no facts block appears', () => {
  const messages = buildMinimalSummarizeMessages({ recentTranscript: words(80), mode: 'speaker', maxWords: 12, style: 'simple' });
  assert.doesNotMatch(messages[0].content, /Facts from the text/);
});

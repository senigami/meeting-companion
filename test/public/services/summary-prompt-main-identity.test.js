import test from 'node:test';
import assert from 'node:assert/strict';

import { buildMinimalSummarizeMessages, computeSummaryPromptHash } from '../../../public/services/summary-prompt-minimal.js';
import { buildMinimalSummarizeMessages as mainMessages, computeSummaryPromptHash as mainHash } from './fixtures/main-summary-prompt-minimal.js';

const words = (n) => Array.from({ length: n }, (_, i) => (i % 7 === 0 ? 'Alma' : `word${i}`)).join(' ');
const HISTORY = [{ spoken: 'Earlier said.', shown: 'Earlier shown.' }];

test('the standard request for 1 to 60 words is byte-identical to the one main sent, in every mode', () => {
  for (const mode of ['speaker', 'prayer', 'information', 'song']) {
    for (const level of ['brief', 'condense']) {
      for (const language of ['en', 'auto']) {
        for (let n = 1; n <= 60; n += 1) {
          const args = { recentTranscript: words(n), mode, maxWords: 12, level, language, history: n % 2 ? HISTORY : [] };
          assert.equal(
            JSON.stringify(buildMinimalSummarizeMessages(args)),
            JSON.stringify(mainMessages(args)),
            `${mode}/${level}/${language} at ${n} words`
          );
        }
      }
    }
  }
});

test('over 60 words the single-call fallback is still main\'s request', () => {
  for (const n of [61, 80, 90, 120, 200, 300]) {
    const args = { recentTranscript: words(n), mode: 'speaker', maxWords: 12 };
    assert.equal(JSON.stringify(buildMinimalSummarizeMessages(args)), JSON.stringify(mainMessages(args)), `${n} words`);
  }
});

test('the pinned standard hash is main\'s hash', () => {
  assert.equal(computeSummaryPromptHash(), mainHash());
  assert.equal(computeSummaryPromptHash(), 'e239501f');
});

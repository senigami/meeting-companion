import test from 'node:test';
import assert from 'node:assert/strict';

import {
  syncSpeechLanguageControl,
  updatePrayerIntervalControl,
  updateSummaryIntervalControl,
  updateSummaryMaxWordsControl
} from '../../../public/controller/view.js';
import { createElement } from './runtime-test-helpers.js';

function speedCtx(state = {}) {
  return {
    state: {
      summaryIntervalSeconds: 20, autoIntervalSeconds: 20, summaryMaxWords: 10,
      summaryIntervalBudget: { exceedsMax: false }, readingBudget: { marginal: false },
      speedOverrideSeconds: null, prayerIntervalSeconds: 8,
      ...state
    },
    dom: {
      summaryIntervalInput: createElement({ value: '0' }),
      summaryIntervalValue: createElement({ textContent: '' }),
      summaryIntervalAuto: createElement(),
      prayerIntervalInput: createElement({ value: '0' }),
      prayerIntervalValue: createElement({ textContent: '' }),
      summaryMaxWordsInput: createElement({ value: '0' }),
      summaryMaxWordsValue: createElement({ textContent: '' })
    }
  };
}

test('on Auto the slider shows the reading-pace interval, is live, and the Auto button is off', () => {
  const ctx = speedCtx();
  updateSummaryIntervalControl(ctx);
  assert.equal(ctx.dom.summaryIntervalInput.value, '20');
  assert.equal(ctx.dom.summaryIntervalInput.disabled, false);
  assert.equal(ctx.dom.summaryIntervalValue.textContent, 'Auto, 20s');
  assert.equal(ctx.dom.summaryIntervalAuto.disabled, true);
});

test('with a hand-set speed the slider shows it, the Auto button is on, and words per card hands over', () => {
  const ctx = speedCtx({ speedOverrideSeconds: 9, summaryIntervalSeconds: 9, mainPacing: { maxWords: 6 } });
  updateSummaryIntervalControl(ctx);
  assert.equal(ctx.dom.summaryIntervalInput.value, '9');
  assert.equal(ctx.dom.summaryIntervalValue.textContent, '9s');
  assert.equal(ctx.dom.summaryIntervalAuto.disabled, false);

  updateSummaryMaxWordsControl(ctx);
  assert.equal(ctx.dom.summaryMaxWordsInput.disabled, true);
  assert.equal(ctx.dom.summaryMaxWordsValue.textContent, '6 words, set by the update speed');
});

test('back on Auto the words slider is live again', () => {
  const ctx = speedCtx({ speedOverrideSeconds: 9 });
  updateSummaryMaxWordsControl(ctx);
  ctx.state.speedOverrideSeconds = null;
  updateSummaryMaxWordsControl(ctx);
  assert.equal(ctx.dom.summaryMaxWordsInput.disabled, false);
  assert.equal(ctx.dom.summaryMaxWordsValue.textContent, '10 words');
});

test('the too-short warning belongs to Auto only', () => {
  const auto = speedCtx({ summaryIntervalBudget: { exceedsMax: true }, summaryIntervalSeconds: 30, autoIntervalSeconds: 30 });
  updateSummaryIntervalControl(auto);
  assert.match(auto.dom.summaryIntervalValue.textContent, /too short for this reader/);

  const hand = speedCtx({ summaryIntervalBudget: { exceedsMax: true }, speedOverrideSeconds: 12 });
  updateSummaryIntervalControl(hand);
  assert.doesNotMatch(hand.dom.summaryIntervalValue.textContent, /too short/);
});

test('the prayer slider shows its own seconds and the words they allow', () => {
  const ctx = speedCtx({ prayerIntervalSeconds: 12, prayerPacing: { maxWords: 6 } });
  updatePrayerIntervalControl(ctx);
  assert.equal(ctx.dom.prayerIntervalInput.value, '12');
  assert.equal(ctx.dom.prayerIntervalValue.textContent, '12s, about 6 words');

  const noPacing = speedCtx();
  updatePrayerIntervalControl(noPacing);
  assert.equal(noPacing.dom.prayerIntervalValue.textContent, '8s');
});

function languageCtx(transcriptionSource, speechLanguage) {
  const autoOption = { value: 'auto', disabled: false };
  return {
    autoOption,
    ctx: {
      state: { transcriptionSource, speechLanguage },
      dom: {
        speechLanguageSelect: createElement({
          value: speechLanguage,
          querySelector: (selector) => (selector === 'option[value="auto"]' ? autoOption : null)
        }),
        speechLanguageNote: createElement({ textContent: '' })
      }
    }
  };
}

test('under the browser recognizer Auto-detect is switched off with an honest note, and English is shown', () => {
  const { ctx, autoOption } = languageCtx('browser', 'auto');
  syncSpeechLanguageControl(ctx);
  assert.equal(autoOption.disabled, true);
  assert.equal(ctx.dom.speechLanguageSelect.value, 'en');
  assert.match(ctx.dom.speechLanguageNote.textContent, /Chrome hears English only/);
});

test('with OpenAI transcription Auto-detect is available and the stored choice shows', () => {
  const { ctx, autoOption } = languageCtx('openai', 'auto');
  syncSpeechLanguageControl(ctx);
  assert.equal(autoOption.disabled, false);
  assert.equal(ctx.dom.speechLanguageSelect.value, 'auto');
  assert.doesNotMatch(ctx.dom.speechLanguageNote.textContent, /Chrome hears English only/);
});

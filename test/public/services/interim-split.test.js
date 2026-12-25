import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MIN_SPLIT_WORDS,
  chooseSplitPoint,
  decideInterimSplit,
  normalizeWord,
  splitAtCount,
  stripConsumedPrefix
} from '../../../public/services/interim-split.js';

const wordsIn = (text) => text.split(/\s+/).filter(Boolean);

// One utterance cut as the runtime cuts it: choose a point in whatever has not been committed yet,
// commit the head, and remember its words.
function cutOnce(interimText, consumed) {
  const unconsumed = stripConsumedPrefix(interimText, consumed).text;
  const point = chooseSplitPoint(unconsumed);
  const { head } = splitAtCount(unconsumed, point.count);
  return { head, consumed: consumed.concat(wordsIn(head)) };
}

test('the last filler word ends the head, and you know counts as one filler', () => {
  const um = chooseSplitPoint('we went to the store on saturday and um then we drove home after the game');
  assert.equal(um.reason, 'filler');
  assert.equal(wordsIn('we went to the store on saturday and um')[um.count - 1], 'um');

  const youKnow = chooseSplitPoint('and we were going down the road you know it was late and everyone was tired');
  assert.equal(youKnow.reason, 'filler');
  assert.equal(youKnow.count, wordsIn('and we were going down the road you know').length);
});

test('the later of two fillers wins', () => {
  const text = 'so uh we gathered at the church early and um set up the chairs for everyone';
  const point = chooseSplitPoint(text);
  assert.equal(point.reason, 'filler');
  assert.equal(splitAtCount(text, point.count).head.endsWith('um'), true);
});

test('with no filler the last sentence end is used, then the last clause end, then the last whole word', () => {
  const sentence = chooseSplitPoint('We left early on Sunday morning. Then the car broke down near the bridge and');
  assert.equal(sentence.reason, 'sentence');
  assert.equal(sentence.count, 6);

  const clause = chooseSplitPoint('when we all got there today, the whole family was waiting and the food was ready');
  assert.equal(clause.reason, 'clause');
  assert.equal(clause.count, 6);

  const text = 'the whole family was waiting and the food was already on the tab';
  const word = chooseSplitPoint(text);
  assert.equal(word.reason, 'word');
  assert.equal(word.count, wordsIn(text).length - 1);
});

test('a split that would leave fewer than six words in the head is never chosen', () => {
  assert.equal(chooseSplitPoint('um I think so'), null);
  assert.equal(chooseSplitPoint('one two three four five six'), null);
  assert.equal(chooseSplitPoint(''), null);
  assert.equal(chooseSplitPoint('one two three four five six seven').count, MIN_SPLIT_WORDS);
  // A filler too early is skipped in favour of a later boundary that is long enough.
  const early = chooseSplitPoint('um we went to the market on Friday. After that we came home');
  assert.equal(early.reason, 'sentence');
});

test('stripping removes exactly the committed words when the text still starts with them', () => {
  const consumed = wordsIn('We went to the store on Saturday');
  const result = stripConsumedPrefix('we went to the store on saturday and then we drove home', consumed);
  assert.equal(result.how, 'exact');
  assert.equal(result.text, 'and then we drove home');
});

test('stripping ignores case and punctuation, so Chrome adding commas or capitals does not break the match', () => {
  const consumed = ['we', 'went', 'to', 'the', 'store'];
  const result = stripConsumedPrefix('We went, to the store. And then we left', consumed);
  assert.equal(result.text, 'And then we left');
});

test('a rewrite that grows the head before the anchor keeps the final whole, so no word is lost', () => {
  const consumed = wordsIn('we are gonna go to the store on saturday');
  const final = 'We are going to go to the store on Saturday and then we drove home';
  const result = stripConsumedPrefix(final, consumed);
  assert.equal(result.matched, false);
  assert.equal(result.text, final);
});

test('a rewrite that keeps the head length still anchors the cut', () => {
  const consumed = wordsIn('we are going to the store on saturday');
  const final = 'Well are going to the store on Saturday and then we drove home';
  const result = stripConsumedPrefix(final, consumed);
  assert.equal(result.how, 'anchor');
  assert.equal(result.text, 'and then we drove home');
});

test('a rewrite inside the head that changes the word count keeps every word', () => {
  const consumed = wordsIn('i think we are gonna go');
  const final = 'I think we are going to go to church today';
  const result = stripConsumedPrefix(final, consumed);
  assert.equal(result.how, 'mismatch');
  assert.equal(result.text, final);
});

test('numbers spoken versus written do not match, so the final is kept whole (Send now cut)', () => {
  const consumed = wordsIn('we sang hymn 1 4 2');
  const final = 'We sang hymn 142 today and then we prayed.';
  const result = stripConsumedPrefix(final, consumed);
  assert.equal(result.matched, false);
  assert.equal(result.text, final);
});

test('a text that does not start like the head is a different utterance and is left whole', () => {
  const consumed = wordsIn('alpha bravo charlie delta echo foxtrot');
  const result = stripConsumedPrefix('one two three four five six seven eight nine', consumed);
  assert.equal(result.how, 'mismatch');
  assert.equal(result.matched, false);
  assert.equal(result.text, 'one two three four five six seven eight nine');
});

test('nothing committed means the text passes through unchanged', () => {
  assert.deepEqual(stripConsumedPrefix('hello   there', []), { text: 'hello there', how: 'none', matched: true });
  assert.equal(stripConsumedPrefix('hello there', undefined).text, 'hello there');
});

test('simulated sequence: interims, a cut, then the final leaves no word sent twice and none lost', () => {
  const spoken = 'we drove to the lake on saturday and um everyone brought a sandwich and the kids swam until dark then we went home';
  const all = wordsIn(spoken);
  const sent = [];

  const first = cutOnce(all.slice(0, 16).join(' '), []);
  sent.push(first.head);

  // A later interim shows only what has not been committed.
  assert.equal(
    stripConsumedPrefix(all.slice(0, 22).join(' '), first.consumed).text,
    all.slice(wordsIn(first.head).length, 22).join(' ')
  );

  // The final carries the whole utterance, capitalised and punctuated by Chrome.
  const final = `${spoken.charAt(0).toUpperCase()}${spoken.slice(1)}.`;
  sent.push(stripConsumedPrefix(final, first.consumed).text);

  assert.deepEqual(wordsIn(sent.join(' ')).map(normalizeWord), all.map(normalizeWord));
});

test('simulated sequence: two cuts in one utterance accumulate, and the final trims both', () => {
  const spoken = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen';
  const all = wordsIn(spoken);
  const sent = [];

  const first = cutOnce(all.slice(0, 9).join(' '), []);
  sent.push(first.head);
  const second = cutOnce(all.slice(0, 17).join(' '), first.consumed);
  sent.push(second.head);
  sent.push(stripConsumedPrefix(spoken, second.consumed).text);

  assert.deepEqual(wordsIn(sent.join(' ')), all);
});

test('simulated sequence: Chrome grows an early word between the cut and the final, and no word is lost', () => {
  const heard = 'we are gonna meet at the church on saturday morning and bring a dish to share';
  const first = cutOnce(heard.split(' ').slice(0, 11).join(' '), []);
  const final = 'We are going to meet at the church on Saturday morning and bring a dish to share.';
  const rest = stripConsumedPrefix(final, first.consumed).text;
  // The head grew ("gonna" to "going to"), so the final is kept whole: words repeat, none is lost.
  const keptWords = wordsIn(`${first.head} ${rest}`).map(normalizeWord);
  for (const word of wordsIn(final).map(normalizeWord)) assert.ok(keptWords.includes(word), `"${word}" is kept`);
  assert.equal(keptWords.filter((word) => word === 'dish').length, 1);
  assert.equal(keptWords.at(-1), 'share');
});

test('decideInterimSplit leaves a bucket with waiting final text alone', () => {
  const base = { now: 100000, tickAt: 100000, changedAt: 90000, startedAt: 70000, intervalMs: 20000, settleMs: 2000, interimWords: 20 };
  assert.deepEqual(decideInterimSplit({ ...base, waitingFinals: true }), { action: 'none' });
});

test('decideInterimSplit needs interim text that has been growing for the whole interval', () => {
  const base = { now: 100000, tickAt: 100000, changedAt: 90000, intervalMs: 20000, settleMs: 2000, interimWords: 20 };
  assert.deepEqual(decideInterimSplit({ ...base, startedAt: null }), { action: 'none' });
  assert.deepEqual(decideInterimSplit({ ...base, startedAt: 90000 }), { action: 'none' });
  assert.deepEqual(decideInterimSplit({ ...base, startedAt: 80000 }), { action: 'commit' });
  assert.deepEqual(decideInterimSplit({ ...base, startedAt: 70000, interimWords: 5 }), { action: 'none' });
});

test('decideInterimSplit waits for the text to stop changing, but never longer than the settle time', () => {
  const base = { tickAt: 100000, startedAt: 70000, intervalMs: 20000, settleMs: 2000, interimWords: 20 };
  const changing = decideInterimSplit({ ...base, now: 100000, changedAt: 99800 });
  assert.equal(changing.action, 'wait');
  assert.equal(changing.waitMs, 1800);

  // Still changing at the deadline: cut as it stands.
  assert.deepEqual(decideInterimSplit({ ...base, now: 102000, changedAt: 101900 }), { action: 'commit' });
  // Stopped changing before the deadline: cut at once.
  assert.deepEqual(decideInterimSplit({ ...base, now: 101500, changedAt: 99400 }), { action: 'commit' });
});

test('words Chrome puts in front of a short sent head are kept, never trimmed with it', () => {
  // A short head's last words can appear further into the final than they sat in the head; the words
  // before them were never sent, so the final is kept whole (a repeat, not a loss).
  const cases = [
    [['we'], 'Well we went home.', 'Well we went home.'],
    [['thank', 'you'], 'And thank you all.', 'And thank you all.'],
    [['we', 'sang', 'hymn'], 'So we sang hymn 142 today.', 'So we sang hymn 142 today.'],
    [['the'], 'A man went to the store.', 'A man went to the store.']
  ];
  for (const [sent, final, kept] of cases) {
    const result = stripConsumedPrefix(final, sent);
    assert.equal(result.text, kept, `sent "${sent.join(' ')}" then final "${final}"`);
    assert.equal(result.matched, false);
  }
});

test('an anchor at or before its place in the sent words still trims the sent part', () => {
  assert.equal(stripConsumedPrefix('so we went home', ['um', 'so', 'we', 'went']).text, 'home');
});

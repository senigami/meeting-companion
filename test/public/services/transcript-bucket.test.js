import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bucketText,
  discardWaiting,
  editChunk,
  isChunkInFlight,
  isPassthroughEligible,
  isSingleSentence,
  partitionBucket,
  removeChunk,
  removeConsumed,
  splitAtLastTerminator,
  takeOldestModeRun,
  trimBucket
} from '../../../public/services/transcript-bucket.js';

const NOW = 1_000_000;

test('splitAtLastTerminator keeps the dangling tail', () => {
  assert.deepEqual(
    splitAtLastTerminator('We sang hymn 152. And then the bishop'),
    { complete: 'We sang hymn 152.', tail: 'And then the bishop' }
  );
  assert.deepEqual(splitAtLastTerminator('no punctuation here'), { complete: '', tail: 'no punctuation here' });
  assert.deepEqual(splitAtLastTerminator(''), { complete: '', tail: '' });
});

test('older finals are consumable even without punctuation', () => {
  const chunks = [
    { text: 'welcome everyone to the meeting', at: NOW - 5000 },
    { text: 'we will start with a hymn', at: NOW - 1000 }
  ];
  const { consumable, remainder } = partitionBucket(chunks, { now: NOW });
  assert.equal(consumable.length, 1);
  assert.equal(consumable[0].text, 'welcome everyone to the meeting');
  assert.equal(remainder.length, 1);
  assert.equal(remainder[0].text, 'we will start with a hymn');
});

test('the newest punctuated final is fully consumable', () => {
  const chunks = [{ text: 'The closing hymn is number 152.', at: NOW - 1000 }];
  const { consumable, remainder } = partitionBucket(chunks, { now: NOW });
  assert.equal(consumable.length, 1);
  assert.equal(remainder.length, 0);
});

test('a fresh unpunctuated newest final stays in the bucket', () => {
  const chunks = [{ text: 'and then we will hear from', at: NOW - 1000 }];
  const { consumable, remainder } = partitionBucket(chunks, { now: NOW });
  assert.equal(consumable.length, 0);
  assert.equal(remainder.length, 1);
});

test('a settled unpunctuated final eventually drains', () => {
  const chunks = [{ text: 'and then we will hear from the choir', at: NOW - 25000 }];
  const { consumable, remainder } = partitionBucket(chunks, { now: NOW, settleMs: 20000 });
  assert.equal(consumable.length, 1);
  assert.equal(remainder.length, 0);
});

test('isSingleSentence accepts one complete sentence', () => {
  assert.equal(isSingleSentence('The closing hymn is number 152.'), true);
});

test('isSingleSentence rejects unpunctuated text', () => {
  assert.equal(isSingleSentence('no punctuation here'), false);
});

test('isSingleSentence rejects two merged sentences', () => {
  assert.equal(isSingleSentence('Yes. No.'), false);
});

test('isSingleSentence accepts a trailing close-quote via TERMINAL_END', () => {
  assert.equal(isSingleSentence('He said "we\'re done."'), true);
});

test('isPassthroughEligible accepts a short single sentence', () => {
  assert.equal(isPassthroughEligible('Amen.', 4), true);
});

test('isPassthroughEligible accepts a word count exactly at the budget', () => {
  assert.equal(isPassthroughEligible('This sentence has exactly six words.', 6), true);
});

test('isPassthroughEligible rejects a word count one over budget', () => {
  assert.equal(isPassthroughEligible('This sentence has exactly seven words total.', 6), false);
});

test('isPassthroughEligible rejects unpunctuated text', () => {
  assert.equal(isPassthroughEligible('No period here', 10), false);
});

test('isPassthroughEligible rejects two sentences even within budget', () => {
  assert.equal(isPassthroughEligible('Yes. No.', 10), false);
});

test('isPassthroughEligible rejects empty text', () => {
  assert.equal(isPassthroughEligible('', 10), false);
});

test('isPassthroughEligible rejects a non-finite budget', () => {
  assert.equal(isPassthroughEligible('Amen.', NaN), false);
});

test('isPassthroughEligible rejects a short punctuated Thai sentence', () => {
  assert.equal(isPassthroughEligible('ฉันรู้ว่านี่เป็นความจริง.', 10), false);
});

test('isPassthroughEligible rejects a short punctuated Chinese sentence', () => {
  assert.equal(isPassthroughEligible('我知道这是真的.', 10), false);
});

test('isPassthroughEligible still accepts Latin-script text with accents', () => {
  assert.equal(isPassthroughEligible('Café is open.', 10), true);
});

test('only the complete leading sentences of the newest chunk are consumable', () => {
  const chunks = [{ text: 'We sang hymn 152. And then the bishop', at: NOW - 1000 }];
  const { consumable, remainder } = partitionBucket(chunks, { now: NOW });
  assert.equal(consumable[0].text, 'We sang hymn 152.');
  assert.equal(remainder[0].text, 'And then the bishop');
});

test('removeConsumed drops fully consumed chunks and keeps split tails', () => {
  const chunks = [
    { text: 'welcome everyone', at: NOW - 5000 },
    { text: 'We sang hymn 152. And then the bishop', at: NOW - 1000 }
  ];
  const consumed = [
    { text: 'welcome everyone', at: NOW - 5000 },
    { text: 'We sang hymn 152.', at: NOW - 1000 }
  ];
  const remaining = removeConsumed(chunks, consumed);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].text, 'And then the bishop');
});

test('removeConsumed leaves chunks that arrived after partition untouched', () => {
  const chunks = [
    { text: 'old line', at: NOW - 5000 },
    { text: 'brand new line', at: NOW }
  ];
  const remaining = removeConsumed(chunks, [{ text: 'old line', at: NOW - 5000 }]);
  assert.deepEqual(remaining.map((chunk) => chunk.text), ['brand new line']);
});

// #157: two chunks sharing one `at` (same-millisecond finals, or a watchdog rewrite of the chunk
// it targets) where one text prefixes the other. A find()-based match let the second bucket chunk
// re-match the already-consumed item, silently eating real, never-sent text off its front.
test('removeConsumed does not let a second same-`at` chunk re-match an already-consumed item', () => {
  const remaining = removeConsumed(
    [{ text: 'Hi', at: 2000 }, { text: 'History lesson', at: 2000 }],
    [{ text: 'Hi', at: 2000 }]
  );
  // The first chunk is the one actually consumed and drops out; the second is untouched, never
  // sliced -- not the pre-fix "story lesson", which corrupted text nobody sent.
  assert.deepEqual(remaining.map((chunk) => chunk.text), ['History lesson']);
});

// #163: the same pair in either list order. Consumed 'Hi' claims the chunk that is exactly 'Hi'
// before any prefix match, so 'History lesson' is never sliced.
test('removeConsumed gives the same result whichever order an exact chunk and its longer sibling arrive in', () => {
  const consumed = [{ text: 'Hi', at: 2000 }];
  const hi = { text: 'Hi', at: 2000 };
  const history = { text: 'History lesson', at: 2000 };
  assert.deepEqual(removeConsumed([history, hi], consumed), [history]);
  assert.deepEqual(removeConsumed([hi, history], consumed), [history]);
});

test('bucketText joins chunks with the interim preview and caps length from the end', () => {
  const chunks = [{ text: 'first part', at: NOW }];
  assert.equal(bucketText(chunks, 'still speaking'), 'first part still speaking');
  const long = bucketText([{ text: 'x'.repeat(50), at: NOW }], '', { maxChars: 10 });
  assert.equal(long.length, 10);
});

test('trimBucket drops the oldest whole chunks beyond the cap but never the newest', () => {
  const chunks = [
    { text: 'a'.repeat(30), at: 1 },
    { text: 'b'.repeat(30), at: 2 },
    { text: 'c'.repeat(30), at: 3 }
  ];
  const trimmed = trimBucket(chunks, { maxChars: 65 });
  assert.deepEqual(trimmed.map((chunk) => chunk.text[0]), ['b', 'c']);
  const single = trimBucket([{ text: 'z'.repeat(500), at: 1 }], { maxChars: 100 });
  assert.equal(single.length, 1);
});

test('takeOldestModeRun sends and would-consume the exact same set on a backlog well over 1000 characters', () => {
  // Three chunks, each 400 chars, well past the old 1000-char send cap -- this is the scenario the
  // head-slicing bug destroyed: a large backlog handed to a slicer that keeps only the tail.
  const chunks = [
    { at: NOW, text: 'A'.repeat(400), mode: 'speaker' },
    { at: NOW + 1, text: 'B'.repeat(400), mode: 'speaker' },
    { at: NOW + 2, text: 'C'.repeat(400), mode: 'speaker' }
  ];

  const run = takeOldestModeRun(chunks, { defaultMode: 'speaker' });

  // Sent-set equals consumed-set, asserted on the actual strings -- not lengths or counts.
  assert.deepEqual(run.chunks, chunks);
  assert.equal(run.text, `${'A'.repeat(400)} ${'B'.repeat(400)} ${'C'.repeat(400)}`);
  assert.equal(run.text.length, 1202);
  assert.equal(run.mode, 'speaker');
});

test('takeOldestModeRun stops at the first mode change, leaving the later mode for its own call', () => {
  const chunks = [
    { at: NOW, text: 'welcome everyone', mode: 'speaker' },
    { at: NOW + 1, text: 'we will now sing', mode: 'speaker' },
    { at: NOW + 2, text: 'a brief announcement', mode: 'information' }
  ];

  const run = takeOldestModeRun(chunks, { defaultMode: 'speaker' });

  assert.deepEqual(run.chunks.map((chunk) => chunk.text), ['welcome everyone', 'we will now sing']);
  assert.equal(run.mode, 'speaker');
  assert.equal(run.text, 'welcome everyone we will now sing');
});

test('takeOldestModeRun starts a run from the current mode when the leading chunk was never tagged', () => {
  const chunks = [{ at: NOW, text: 'untagged legacy chunk' }];
  const run = takeOldestModeRun(chunks, { defaultMode: 'information' });
  assert.equal(run.mode, 'information');
  assert.deepEqual(run.chunks, chunks);
});

test('takeOldestModeRun throws rather than silently sending a slice of a run larger than the cap', () => {
  const chunks = [
    { at: NOW, text: 'X'.repeat(2000), mode: 'speaker' }
  ];
  assert.throws(() => takeOldestModeRun(chunks, { defaultMode: 'speaker', maxChars: 1600 }));
});

// Issue #40: the run reports the speaker its own leading chunk was captured under, the same
// precedent already established for mode -- a card must read under the speaker who actually said
// it, not whoever the operator has since typed into the name field.
test('takeOldestModeRun carries the run\'s own leading speaker, not the current one', () => {
  const chunks = [
    { at: NOW, text: 'first sentence', mode: 'speaker', speaker: 'Alpha' },
    { at: NOW + 1, text: 'second sentence', mode: 'speaker', speaker: 'Alpha' }
  ];

  // defaultSpeaker stands in for "whoever is typed in right now" -- deliberately different from
  // the chunks' own recorded speaker, to prove the run reports the CHUNK's speaker, not the default.
  const run = takeOldestModeRun(chunks, { defaultMode: 'speaker', defaultSpeaker: 'Someone Else Entirely' });
  assert.equal(run.speaker, 'Alpha');
});

test('takeOldestModeRun falls back to defaultSpeaker for a chunk that was never speaker-tagged', () => {
  const chunks = [{ at: NOW, text: 'untagged legacy chunk', mode: 'speaker' }];
  const run = takeOldestModeRun(chunks, { defaultMode: 'speaker', defaultSpeaker: 'Fallback Name' });
  assert.equal(run.speaker, 'Fallback Name');
});

test('takeOldestModeRun returns nothing for an empty or all-blank bucket', () => {
  assert.deepEqual(
    takeOldestModeRun([], { defaultMode: 'speaker' }),
    { chunks: [], mode: 'speaker', speaker: null, text: '' }
  );
});

// Issue #51. Reproduced from the real shape before the fix: one run spanning two speakers was
// labelled with the leading speaker, so a card asserted Brother Ashcroft said "I lost my job last
// year" when Sister Ellsworth said it. A reader who cannot hear the room cannot detect that, which
// makes a wrong label worse than no label.
test('a run breaks on a speaker change, so a card never carries one person name over another person words', () => {
  const chunks = [
    { text: 'I know the Church is true.', at: 1, mode: 'speaker', speaker: 'Brother Ashcroft' },
    { text: 'Thank you Brother Ashcroft. I lost my job last year.', at: 2, mode: 'speaker', speaker: 'Sister Ellsworth' }
  ];

  const first = takeOldestModeRun(chunks, { defaultMode: 'speaker', defaultSpeaker: '' });
  assert.equal(first.speaker, 'Brother Ashcroft');
  assert.equal(first.text, 'I know the Church is true.');
  assert.ok(!first.text.includes('lost my job'), 'the second speaker words must not be in the first card');

  const second = takeOldestModeRun(chunks.slice(first.chunks.length), { defaultMode: 'speaker', defaultSpeaker: '' });
  assert.equal(second.speaker, 'Sister Ellsworth');
  assert.match(second.text, /lost my job/);
});

test('a chunk carrying no speaker inherits the run rather than breaking it or starting a false one', () => {
  // Untagged chunks are real: anything buffered before #40 shipped, or a null round-tripped through
  // a replayed recording. Treating absent as a change would split a single person mid-sentence and
  // attach whatever the operator has typed right now to the remainder.
  const chunks = [
    { text: 'First part of one thought.', at: 1, mode: 'speaker', speaker: 'Brother Ashcroft' },
    { text: 'Second part of the same thought.', at: 2, mode: 'speaker' },
    { text: 'Now somebody else.', at: 3, mode: 'speaker', speaker: 'Sister Ellsworth' }
  ];

  const run = takeOldestModeRun(chunks, { defaultMode: 'speaker', defaultSpeaker: 'Someone Typed Later' });
  assert.equal(run.chunks.length, 2, 'the untagged chunk stays with the speaker it followed');
  assert.equal(run.speaker, 'Brother Ashcroft');
  assert.ok(!run.text.includes('somebody else'), 'and the real speaker change still ends the run');
});

test('mode still breaks a run even when the speaker has not changed', () => {
  // The speaker boundary is additional, not a replacement.
  const chunks = [
    { text: 'Talking about the meeting.', at: 1, mode: 'speaker', speaker: 'Brother Ashcroft' },
    { text: 'Closing hymn is 301.', at: 2, mode: 'information', speaker: 'Brother Ashcroft' }
  ];
  const run = takeOldestModeRun(chunks, { defaultMode: 'speaker', defaultSpeaker: '' });
  assert.equal(run.chunks.length, 1);
  assert.equal(run.mode, 'speaker');
});

test('hasNonLatinLetter flags any letter outside Latin script and ignores punctuation and digits', async () => {
  const { hasNonLatinLetter } = await import('../../../public/services/transcript-bucket.js');
  assert.equal(hasNonLatinLetter('はい。'), true);
  assert.equal(hasNonLatinLetter('Руси.'), true);
  assert.equal(hasNonLatinLetter('Proszę bardzo.'), false);
  assert.equal(hasNonLatinLetter('Hymn 19, amen.'), false);
});

// Operator edits to the waiting bucket.
const waiting = () => [
  { text: 'First sentence.', at: 100, mode: 'speaker' },
  { text: 'Second sentence.', at: 200, mode: 'speaker' },
  { text: 'Third sentence.', at: 300, mode: 'speaker' }
];

test('removeChunk deletes exactly the chunk that was asked for', () => {
  const chunks = waiting();
  const next = removeChunk(chunks, { at: 200, text: 'Second sentence.' });
  assert.deepEqual(next.map((chunk) => chunk.at), [100, 300]);
  assert.equal(chunks.length, 3, 'the input array is not mutated');
});

test('removeChunk tells apart two chunks that share a capture time', () => {
  const chunks = [{ text: 'One.', at: 5 }, { text: 'Two.', at: 5 }];
  assert.deepEqual(removeChunk(chunks, { at: 5, text: 'Two.' }).map((chunk) => chunk.text), ['One.']);
});

test('an in-flight chunk is locked: remove and edit hand back the same array', () => {
  const chunks = waiting();
  const inFlight = [{ at: 200, text: 'Second sentence.' }];
  assert.equal(removeChunk(chunks, chunks[1], inFlight), chunks);
  assert.equal(editChunk(chunks, chunks[1], 'Changed.', inFlight), chunks);
});

test('a chunk with an in-flight prefix is still locked as a whole', () => {
  const chunk = { at: 7, text: 'Sent part. Newer tail.' };
  assert.equal(isChunkInFlight(chunk, [{ at: 7, text: 'Sent part.' }]), true);
  assert.equal(isChunkInFlight(chunk, [{ at: 8, text: 'Sent part.' }]), false);
});

test('removeChunk of something no longer in the bucket changes nothing', () => {
  const chunks = waiting();
  assert.equal(removeChunk(chunks, { at: 999, text: 'Gone.' }), chunks);
});

test('editChunk replaces the text and keeps the capture time, mode and position', () => {
  const next = editChunk(waiting(), { at: 200, text: 'Second sentence.' }, '  Second   sentence, fixed. ');
  assert.equal(next[1].text, 'Second sentence, fixed.');
  assert.equal(next[1].at, 200);
  assert.equal(next[1].mode, 'speaker');
  assert.equal(next.length, 3);
});

test('editChunk refuses an empty or unchanged edit', () => {
  const chunks = waiting();
  assert.equal(editChunk(chunks, chunks[0], '   '), chunks);
  assert.equal(editChunk(chunks, chunks[0], 'First sentence.'), chunks);
});

test('discardWaiting removes everything except what is in flight', () => {
  const chunks = waiting();
  const result = discardWaiting(chunks, [{ at: 200, text: 'Second sentence.' }]);
  assert.deepEqual(result.chunks.map((chunk) => chunk.at), [200]);
  assert.deepEqual(result.discarded.map((chunk) => chunk.at), [100, 300]);
});

test('discardWaiting with nothing to discard returns the same array', () => {
  const chunks = waiting();
  const result = discardWaiting(chunks, chunks.map((chunk) => ({ at: chunk.at, text: chunk.text })));
  assert.equal(result.chunks, chunks);
  assert.deepEqual(result.discarded, []);
});

test('the edit helpers leave partitionBucket and removeConsumed semantics alone', () => {
  const chunks = editChunk(waiting(), { at: 100, text: 'First sentence.' }, 'First, edited.');
  const { consumable } = partitionBucket(chunks, { now: 100000 });
  assert.equal(consumable[0].text, 'First, edited.');
  assert.deepEqual(removeConsumed(chunks, [consumable[0]]).map((chunk) => chunk.at), [200, 300]);
});

test('an edit still finds its chunk after the silence timer appended a period while typing', () => {
  const chunks = [{ text: 'Brother Ashcrof spoke', at: 100 }];
  const target = { at: 100, text: 'Brother Ashcrof spoke', index: 0 };
  const grown = [{ text: 'Brother Ashcrof spoke.', at: 100 }];
  const next = editChunk(grown, target, 'Brother Ashcroft spoke');
  assert.equal(next[0].text, 'Brother Ashcroft spoke.', 'the inferred period is kept');
  assert.equal(editChunk(chunks, target, 'Brother Ashcroft spoke')[0].text, 'Brother Ashcroft spoke');
});

test('an edit is refused once part of the chunk was sent (the live text no longer starts with it)', () => {
  const live = [{ text: 'Tail only.', at: 100 }];
  assert.equal(editChunk(live, { at: 100, text: 'Sent part. Tail only.' }, 'Changed.'), live);
  assert.equal(removeChunk(live, { at: 100, text: 'Sent part. Tail only.' }), live);
});

test('two chunks sharing a capture time are told apart by text, then by remembered position', () => {
  const chunks = [{ text: 'Same start. One', at: 5 }, { text: 'Same start. Two', at: 5 }];
  assert.equal(removeChunk(chunks, { at: 5, text: 'Same start. Two' })[0].text, 'Same start. One');
  const ambiguous = [{ text: 'Same start. One', at: 5 }, { text: 'Same start. Two', at: 5 }];
  assert.equal(removeChunk(ambiguous, { at: 5, text: 'Same start.', index: 1 })[0].text, 'Same start. One');
});

test('endsWithAmen looks at the last word only, ignoring case and trailing punctuation', async () => {
  const { endsWithAmen } = await import('../../../public/services/transcript-bucket.js');
  for (const text of ['amen', 'Amen.', "in Jesus' name, amen", 'in the name of Jesus Christ AMEN!', 'Amen."', '  amen  ']) {
    assert.equal(endsWithAmen(text), true, text);
  }
  for (const text of ['amen to that', 'amens', 'we said amen and then sat', '', undefined, null, 'men']) {
    assert.equal(endsWithAmen(text), false, String(text));
  }
});

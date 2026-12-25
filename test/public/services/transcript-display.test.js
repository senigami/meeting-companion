import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createTranscriptItems,
  appendTranscriptItems,
  transcriptOverflow,
  segmentTranscriptText,
  MAX_DISPLAY_ITEMS
} from '../../../public/services/transcript-display.js';

test('segments transcript text into digestible cards', () => {
  assert.deepEqual(
    segmentTranscriptText('First idea. Second idea. Third idea.'),
    ['First idea.', 'Second idea.', 'Third idea.']
  );

  const longSegments = segmentTranscriptText(
    'This is a long passage without punctuation but with enough words to require a break because the display should stay readable from a distance and not become a wall of text.'
  );

  assert.ok(longSegments.length > 1);
  assert.ok(longSegments.every((segment) => segment.length <= 120));
});

test('creates transcript items with mode and source metadata', () => {
  const items = createTranscriptItems({
    text: 'Welcome everyone. Please sit down.',
    mode: 'information',
    source: 'manual',
    createdAt: 123
  });

  assert.equal(items.length, 2);
  assert.equal(items[0].mode, 'information');
  assert.equal(items[0].source, 'manual');
  assert.equal(items[0].createdAt, 123);
  assert.match(items[0].id, /^transcript-/);
  assert.equal(items[1].text, 'Please sit down.');
});

// Issue #40: speaker is a plain display field on the item, attached once per card at creation and
// otherwise inert to segmentation -- multiple cards split from one source text all carry the same
// speaker, since they are all still one person's speech.
test('createTranscriptItems attaches a trimmed speaker to every card split from the same text', () => {
  const items = createTranscriptItems({
    text: 'Welcome everyone. Please sit down.',
    mode: 'speaker',
    source: 'manual',
    speaker: '  Bro. Ashcroft  '
  });

  assert.equal(items.length, 2);
  assert.equal(items[0].speaker, 'Bro. Ashcroft');
  assert.equal(items[1].speaker, 'Bro. Ashcroft');
});

test('createTranscriptItems defaults speaker to empty, never inventing a placeholder', () => {
  const items = createTranscriptItems({
    text: 'A line with no speaker set.',
    mode: 'speaker',
    source: 'manual'
  });

  assert.equal(items[0].speaker, '');
});

test('a title or initial does not end a sentence, so no card ever reads just "Bro."', () => {
  assert.deepEqual(
    segmentTranscriptText('Bro. Smith will speak on service this morning at eleven.'),
    ['Bro. Smith will speak on service this morning at eleven.']
  );
  assert.deepEqual(
    segmentTranscriptText('Sis. Jones and Pres. Lee will conduct.'),
    ['Sis. Jones and Pres. Lee will conduct.']
  );
  assert.deepEqual(
    segmentTranscriptText('J. Reuben Clark said it plainly.'),
    ['J. Reuben Clark said it plainly.']
  );
  // A real sentence break still splits.
  assert.deepEqual(
    segmentTranscriptText('We began with a hymn. Then the bishop spoke.'),
    ['We began with a hymn.', 'Then the bishop spoke.']
  );
});

test('a dotted time-of-day abbreviation does not sever the clause that follows it', () => {
  // The exact bug seen live on the wall: "a.m." was splitting into "a." + "m.", and even after
  // those merged back into one token, the following lowercase clause ("in the chapel.") was left
  // as its own stranded card, severing the funeral's location from the funeral.
  assert.deepEqual(
    segmentTranscriptText('The funeral service for Tom is Thursday at 11:00 a.m. in the chapel.'),
    ['The funeral service for Tom is Thursday at 11:00 a.m. in the chapel.']
  );
});

test('p.m. keeps its lowercase continuation on the same card', () => {
  assert.deepEqual(
    segmentTranscriptText('The meeting starts at 3 p.m. in the main hall.'),
    ['The meeting starts at 3 p.m. in the main hall.']
  );
});

test('e.g. and i.e. keep their lowercase continuation on the same card', () => {
  assert.deepEqual(
    segmentTranscriptText('See the bulletin, e.g. the calendar on page two.'),
    ['See the bulletin, e.g. the calendar on page two.']
  );
  assert.deepEqual(
    segmentTranscriptText('Please review, i.e. read the whole memo, before Friday.'),
    ['Please review, i.e. read the whole memo, before Friday.']
  );
});

test('a genuinely new sentence after a.m./p.m. still splits, because it starts with a capital', () => {
  // "Bring" is a new, capitalized sentence -- the lowercase-continuation guard must not eat it.
  assert.deepEqual(
    segmentTranscriptText('The potluck starts at 6 p.m. Bring a dish to share.'),
    ['The potluck starts at 6 p.m.', 'Bring a dish to share.']
  );
});

test('no split-off fragment ever begins a card in lowercase', () => {
  // A raw, punctuation-light run where a period lands mid-clause (no known abbreviation involved)
  // must still keep the lowercase tail attached to its sentence rather than starting its own card.
  assert.deepEqual(
    segmentTranscriptText('The item was marked ready. even though the paperwork was still open.'),
    ['The item was marked ready. even though the paperwork was still open.']
  );
});

test('one AI response is one card, even the funeral line that used to orphan its location', () => {
  const items = createTranscriptItems({
    text: 'The funeral service for Tom is Thursday at 11:00 a.m. in the chapel.',
    mode: 'information',
    source: 'ai',
    createdAt: 1
  });

  assert.equal(items.length, 1);
  assert.equal(items[0].text, 'The funeral service for Tom is Thursday at 11:00 a.m. in the chapel.');
});

test('a two-sentence AI response is one card, not two -- one model response, one card', () => {
  const items = createTranscriptItems({
    text: 'Welcome everyone. Please sit down.',
    mode: 'information',
    source: 'ai',
    createdAt: 1
  });

  assert.equal(items.length, 1);
  assert.equal(items[0].text, 'Welcome everyone. Please sit down.');
});

test('multi-sentence RAW/manual input still splits into one card per sentence (regression)', () => {
  const items = createTranscriptItems({
    text: 'Welcome everyone. Please sit down.',
    mode: 'information',
    source: 'manual',
    createdAt: 123
  });

  assert.equal(items.length, 2);
  assert.equal(items[0].text, 'Welcome everyone.');
  assert.equal(items[1].text, 'Please sit down.');
});

test('lowercase-continuation guard still holds for raw/manual text', () => {
  const items = createTranscriptItems({
    text: 'The item was marked ready. even though the paperwork was still open.',
    mode: 'information',
    source: 'manual',
    createdAt: 1
  });

  assert.equal(items.length, 1);
  assert.equal(items[0].text, 'The item was marked ready. even though the paperwork was still open.');
});

test('an over-length AI response still gets width-wrapped by the runaway-length safety bound', () => {
  const runawayLine =
    'This is a runaway model response that ignored its own word limit and kept going on and on ' +
    'well past what any obedient fourteen-word line would ever produce, so it must still be ' +
    'wrapped for legibility even though it is a single sentence with no internal punctuation break.';

  const items = createTranscriptItems({
    text: runawayLine,
    mode: 'information',
    source: 'ai',
    createdAt: 1
  });

  assert.ok(items.length > 1, 'a runaway AI line must still be width-wrapped');
  assert.ok(items.every((item) => item.text.length <= 240));
});

// #144. The id is the join key a card-edit or card-remove record resolves against (#142), so two
// cards sharing one is not a display glitch: the edit rewrites the wrong card, and commitItems skips
// the second as already-landed, so a card the reader genuinely saw is never recorded at all.
test('a batch created but never appended still consumes its ids, so a later creation cannot reuse them', () => {
  // Both creations inside one millisecond, which is the only thing the old id had to lean on: the
  // counter advanced on append, so a batch held in the paced release queue left it parked.
  const sameMillisecond = 1750000000000;
  const held = createTranscriptItems({
    text: 'First idea. Second idea. Third idea.',
    mode: 'information',
    source: 'manual',
    createdAt: sameMillisecond
  });
  const created = createTranscriptItems({
    text: 'Fourth idea.',
    mode: 'information',
    source: 'manual',
    createdAt: sameMillisecond
  });

  assert.ok(held.length > 1, 'the held batch needs more than one card for an overlap to be possible');

  const heldIds = new Set(held.map((item) => item.id));
  for (const item of created) {
    assert.ok(!heldIds.has(item.id), `${item.id} was already handed to a card still sitting in the queue`);
  }
});

test('ids are never reused for cards that have already fallen off the wall', () => {
  // Steve's requirement stated directly: the counter keeps climbing past the display cap, so an id
  // is never handed out twice even once the card that first held it has been trimmed away.
  const total = MAX_DISPLAY_ITEMS * 3;
  const seen = new Set();
  let wall = [];

  for (let n = 0; n < total; n += 1) {
    const created = createTranscriptItems({
      text: `Line number ${n}.`,
      mode: 'information',
      source: 'manual',
      createdAt: 1750000000000
    });
    assert.equal(created.length, 1);
    assert.ok(!seen.has(created[0].id), `${created[0].id} came back after its card left the wall`);
    seen.add(created[0].id);

    wall = appendTranscriptItems(wall, created);
    wall = wall.slice(transcriptOverflow(wall).length);
  }

  assert.equal(wall.length, MAX_DISPLAY_ITEMS, 'the wall itself still holds only the cap');
  assert.equal(seen.size, total, 'but every card ever created got an id of its own');
});

test('the newest card is never hidden, even when it is taller than the viewport', async () => {
  const { clippedCardFlags } = await import('../../../public/services/transcript-display.js');
  const card = (top) => ({ getBoundingClientRect: () => ({ top }) });

  // Older cards above the top edge are hidden; the newest one starts above it too (taller than the
  // viewport) and must still show.
  assert.deepEqual(clippedCardFlags([card(-900), card(-300), card(-80)], 0), [true, true, false]);
  assert.deepEqual(clippedCardFlags([card(-80)], 0), [false]);
  // Cards inside the viewport are untouched, and a card exactly on the edge is not cut.
  assert.deepEqual(clippedCardFlags([card(-0.4), card(120)], 0), [false, false]);
  assert.deepEqual(clippedCardFlags([], 0), []);
});

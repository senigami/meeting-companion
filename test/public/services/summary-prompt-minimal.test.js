import test from 'node:test';
import assert from 'node:assert/strict';

import { buildMinimalSummarizeMessages, buildMinimalSummarizePrompt, computeSummaryPromptHash } from '../../../public/services/summary-prompt-minimal.js';


test('a whitespace-only history entry is skipped, not folded in as blank context', async () => {
  const messages = buildMinimalSummarizeMessages({
    recentTranscript: 'New words.',
    mode: 'speaker',
    maxWords: 10,
    history: [{ spoken: '   ', shown: '  ' }, { spoken: 'Real chunk.', shown: 'Real card.' }]
  });

  assert.ok(!messages.some((m) => m.content.trim() === ''), 'no message may have empty content');
  assert.deepEqual(messages.map((m) => m.role), ['system', 'user']);
  assert.match(messages[0].content, /Real chunk\./);
  assert.match(messages[0].content, /Real card\./);
  assert.doesNotMatch(messages[0].content, /"\s*"\s*\/\s*Shown/, 'the whitespace-only entry must not appear as blank context');
  assert.equal(messages.at(-1).content, 'New words.');
});

// 2026-08-09: real evidence prior history sat as user/assistant TURNS (a chat model imitates the
// style of its own preceding turn) rather than as inert context data. Isolated by reproducing a
// real session's "Sandy White said..." repetition streak directly: identical rules, identical ten
// chunks, real turns produced the "Name said" preamble on 7 of 10 cards; the same history folded
// into the system message as plain "Said/Shown" data produced it on none. This is the structural
// guarantee that regression tested against, so it must survive any future edit to this function.
test('prior context is folded into the system message as data, never as user/assistant turns', async () => {
  const messages = buildMinimalSummarizeMessages({
    recentTranscript: 'New words.',
    mode: 'speaker',
    maxWords: 10,
    history: [{ spoken: 'Earlier chunk.', shown: 'Earlier card.' }]
  });

  assert.deepEqual(messages.map((m) => m.role), ['system', 'user'],
    'no assistant turn -- a prior card must never sit where a chat model expects to continue its own style');
  assert.match(messages[0].content, /for context only/i);
  assert.match(messages[0].content, /do not repeat or imitate the wording/i);
  assert.match(messages[0].content, /Earlier chunk\./);
  assert.match(messages[0].content, /Earlier card\./);
  assert.equal(messages.at(-1).content, 'New words.');
});

// Real bug, 2026-08-16 recording: a history block established "Dr. Alexander Gilson"; a later block
// that only said "Gilson will be our speaker" came back as "Dr. Gilson will speak" -- the model
// pulled the title from history context rather than the current block's own text. The history clause
// only forbade repeating WORDING, not pulling FACTS across, so this asserts the new, separate
// constraint is present whenever history exists.
test('the system prompt forbids pulling facts from history into the current summary', async () => {
  const messages = buildMinimalSummarizeMessages({
    recentTranscript: 'Gilson will be our speaker.',
    mode: 'speaker',
    maxWords: 10,
    history: [{ spoken: 'We welcome Dr. Alexander Gilson.', shown: 'Dr. Alexander Gilson.' }]
  });

  assert.match(messages[0].content, /summarize only the Text below/i);
  assert.match(messages[0].content, /if the Text does not say it, leave it out/i);
});

// Real bug, 2026-08-16 recording (#55): a tight maxWords budget kept "Jesus Christ has overcome
// cancer, family drama, and cyberbullying" and dropped the scripture citation ("Alma 34") entirely.
// ANTI_FABRICATION governed fidelity (don't distort a kept reference) but said nothing about which
// content to keep when the budget forces a cut. Asserted across every mode/level branch that includes
// ANTI_FABRICATION, since it is a shared clause.
test('the prompt favors keeping a scripture reference when condensing multiple facts into one', async () => {
  const { buildMinimalSummarizePrompt } = await import('../../../public/services/summary-prompt-minimal.js');
  const cases = [
    { mode: 'speaker', level: 'brief' },
    { mode: 'prayer', level: 'brief' },
    { mode: 'information', level: 'brief' },
    { mode: 'speaker', level: 'condense' },
    { mode: 'prayer', level: 'condense' },
    { mode: 'information', level: 'condense' }
  ];

  for (const { mode, level } of cases) {
    const prompt = buildMinimalSummarizePrompt({ recentTranscript: '', mode, level, maxWords: 10 });
    assert.match(prompt, /favor keeping a scripture or verse reference, and what it\s+actually says, over other detail/i,
      `missing for mode=${mode} level=${level}`);
  }
});

// Real bug, speaker-mode session: 16 of 113 cards opened with the literal words "The person" once a
// continuous talk ran past the point where a name was available to attach (NAME_ATTACHMENT only
// attaches a name when one was actually said and the point needs it). Asserted everywhere THIRD_PERSON
// applies -- prayer mode is exempt, since it never adopts a third-person subject at all.
test('the prompt tells the model not to open every card with a generic placeholder subject', async () => {
  const { buildMinimalSummarizePrompt } = await import('../../../public/services/summary-prompt-minimal.js');
  const cases = [
    { mode: 'speaker', level: 'brief' },
    { mode: 'information', level: 'brief' },
    { mode: 'speaker', level: 'condense' },
    { mode: 'information', level: 'condense' }
  ];

  for (const { mode, level } of cases) {
    const prompt = buildMinimalSummarizePrompt({ recentTranscript: '', mode, level, maxWords: 10 });
    assert.match(prompt, /do not open every card with a generic stand-in subject/i,
      `missing for mode=${mode} level=${level}`);
  }
});

// 2026-08-17: measured against 575 real cards, raw input runs 1-114 words and a straight jump from
// a long raw chunk to a tight card target lost meaning (reproduced live against OpenAI on a real
// scripture chunk). Gated on word count so a short chunk -- most of them, per that measurement --
// gets the unchanged, single-pass prompt. Asserted at the boundary: 30 words is still single-pass,
// 31 gets the two-stage instruction.
test('the two-stage compression instruction appears only once raw input exceeds 30 words', async () => {
  const { buildMinimalSummarizePrompt } = await import('../../../public/services/summary-prompt-minimal.js');
  const words = (n) => Array.from({ length: n }, () => 'word').join(' ');

  const atThreshold = buildMinimalSummarizePrompt({ recentTranscript: words(30), mode: 'speaker', level: 'condense', maxWords: 10 });
  assert.doesNotMatch(atThreshold, /two internal steps/i, 'exactly 30 words must stay single-pass');

  const overThreshold = buildMinimalSummarizePrompt({ recentTranscript: words(31), mode: 'speaker', level: 'condense', maxWords: 10 });
  assert.match(overThreshold, /two internal steps/i, '31 words must trigger the two-stage instruction');
  assert.match(overThreshold, /about 27 words/i);
});

// BRIEF's tight budget can be reached from any raw input length (summary-level.js chooses it by
// reading budget, not input length), so a long raw chunk landing on brief needs the same fix.
test('the two-stage compression instruction also applies to the brief level', async () => {
  const { buildMinimalSummarizePrompt } = await import('../../../public/services/summary-prompt-minimal.js');
  const words = (n) => Array.from({ length: n }, () => 'word').join(' ');

  const prompt = buildMinimalSummarizePrompt({ recentTranscript: words(31), mode: 'speaker', level: 'brief', maxWords: 10 });
  assert.match(prompt, /two internal steps/i);
});

// Independent reimplementation of the same FNV-1a algorithm, applied directly to
// buildMinimalSummarizePrompt's own output rather than going through computeSummaryPromptHash. This
// is the check that the hash genuinely tracks the real prompt text (issue #4's requirement) rather
// than, say, a hand-maintained version constant: if computeSummaryPromptHash stopped calling
// buildMinimalSummarizePrompt, this would diverge from it.
function independentFnv1aHash(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

test('computeSummaryPromptHash hashes the actual prompt text buildMinimalSummarizePrompt produces', async () => {
  const { buildMinimalSummarizePrompt, CARD_WORDS } = await import('../../../public/services/summary-prompt-minimal.js');
  const cases = [
    { mode: 'speaker', level: 'condense' },
    { mode: 'prayer', level: 'condense' },
    { mode: 'information', level: 'condense' },
    { mode: 'speaker', level: 'brief' },
    { mode: 'prayer', level: 'brief' },
    { mode: 'information', level: 'brief' }
  ];
  const combined = ['en', 'auto']
    .flatMap((language) => cases.map((entry) => ({ ...entry, language })))
    .map(({ mode, level, language }) => buildMinimalSummarizePrompt({ recentTranscript: '', mode, level, language, maxWords: CARD_WORDS }))
    .join(' ');

  assert.equal(computeSummaryPromptHash(), independentFnv1aHash(combined));
});

test('computeSummaryPromptHash is a stable value for the current prompt (fails if the prompt text changes unnoticed)', () => {
  // Literal, computed independently of this code path -- not derived from calling the function under
  // test with different inputs. If this ever legitimately needs updating, that itself is the signal
  // that a recording's header hash will look different, which is the whole point of recording it.
  // Updated 2026-08-10 (third time same day): WORD_SELECTIVITY reworded to Steve's own phrasing
  // ("be frugal with your words -- include only the ones that meaningfully contribute to the
  // meaning being conveyed"), replacing the first draft's "be picky... add real information."
  // Updated 2026-08-17: TRANSLATE made an unconditional, standalone rule and the anti-duplication
  // clause reworded as a hard constraint, after two real transcription bugs (untranslated Thai
  // segment; looping on prior phrasing with no named speaker).
  // Updated 2026-08-17: ANTI_FABRICATION extended with a soft preference -- when condensing
  // multiple facts into one, favor keeping a scripture/verse reference over other detail (real bug,
  // #55: "Alma 34" dropped in favor of the surrounding sentence under a 10-word budget). Not a hard
  // requirement -- Steve wants it a tiebreaker, not an added always-keep rule.
  // Updated 2026-08-17: added NO_PLACEHOLDER_SUBJECT, generalizing NAME_ATTACHMENT's restraint to
  // the unnamed case -- a real speaker-mode session measured 16 of 113 cards opening with "The
  // person" once no name was left to attach. Also consolidated brief's own inline duplicate of the
  // same idea into this shared constant.
  // Updated 2026-08-17: the scripture-reference preference extended to cover what the reference
  // actually says, not just the citation itself -- a live rerun of #93 ("...1 Nephi 11:21 says...
  // Behold the Lamb of God") kept the citation but dropped what it revealed, saying only "felt
  // something special."
  // Updated: LDS_CONTEXT added to every branch and the corpus now covers both speech languages.
  // Updated 2026-08-17: NO_PLACEHOLDER_SUBJECT extended -- when a card truly needs an unnamed
  // subject, use "they" instead of "the person"/"the speaker" (Steve: "'They' would be better than
  // 'The Person'", framed as "keep personal identifiers compact").
  assert.equal(computeSummaryPromptHash(), 'bee646c3');
});

test('computeSummaryPromptHash never contains the prompt wording itself', () => {
  const hash = computeSummaryPromptHash();
  assert.match(hash, /^[0-9a-f]{8}$/);
});

test('every branch of the prompt is inside the hashed corpus, so no real prompt edit can leave the hash unmoved', async () => {
  const { buildMinimalSummarizePrompt, CARD_WORDS, PROMPT_HASH_SAMPLE_CASES } =
    await import('../../../public/services/summary-prompt-minimal.js');

  // One line copied by hand out of each branch buildMinimalSummarizePrompt can take. If a branch is
  // not reachable from the sample cases the hash is built from, an edit to it changes the prompt the
  // model actually receives while the recording header keeps claiming the old one (issue #4). The
  // prayer/brief subject was exactly that hole when this was written.
  const branchMarkers = [
    'This is a prayer being offered.',
    'This is somebody speaking to the congregation.',
    'This is meeting information: announcements, dates, times, assignments, logistics.',
    'It must still read as a prayer being offered, not as a report that someone',
    'Summarize the main point of this text using simple words, as',
    'Write in the third person. Do not write as the speaker or use "I".',
    'Pull out the most important information.',
    'Respond only in English. If the text is not English, or is not real speech, return an',
    'You must respond only in English. Under no circumstances output any non-English'
  ];

  const corpus = PROMPT_HASH_SAMPLE_CASES
    .map(({ mode, level, language }) => buildMinimalSummarizePrompt({ recentTranscript: '', mode, level, language, maxWords: CARD_WORDS }))
    .join(' ');

  for (const marker of branchMarkers) {
    assert.ok(corpus.includes(marker), `no sample case reaches the prompt branch containing: ${marker}`);
  }
});

const ALL_MODE_LEVELS = [
  ['speaker', 'condense'], ['prayer', 'condense'], ['information', 'condense'],
  ['speaker', 'brief'], ['prayer', 'brief'], ['information', 'brief']
];

test('the default English setting forbids translating and tells the model to return nothing for non-English text', () => {
  for (const [mode, level] of ALL_MODE_LEVELS) {
    for (const prompt of [
      buildMinimalSummarizePrompt({ recentTranscript: 'x', mode, level }),
      buildMinimalSummarizePrompt({ recentTranscript: 'x', mode, level, language: 'en' })
    ]) {
      assert.ok(prompt.includes('Respond only in English.'), `${mode}/${level}`);
      assert.ok(prompt.includes('return an\nempty response'), `${mode}/${level}`);
      assert.ok(!prompt.includes('(empty text)'), `${mode}/${level}: no literal for the model to echo`);
      assert.ok(!prompt.includes('translate the meaning into English'), `${mode}/${level}`);
    }
  }
});

test('auto-detect keeps the translate instruction and drops the English-only one', () => {
  for (const [mode, level] of ALL_MODE_LEVELS) {
    const prompt = buildMinimalSummarizePrompt({ recentTranscript: 'x', mode, level, language: 'auto' });
    assert.ok(prompt.includes('translate the meaning into English'), `${mode}/${level}`);
    assert.ok(!prompt.includes('Respond only in English.'), `${mode}/${level}`);
  }
});

test('the language reaches the system message built for the provider', () => {
  const en = buildMinimalSummarizeMessages({ recentTranscript: 'x', language: 'en' })[0].content;
  const auto = buildMinimalSummarizeMessages({ recentTranscript: 'x', language: 'auto' })[0].content;
  assert.ok(en.includes('Respond only in English.'));
  assert.ok(auto.includes('translate the meaning into English'));
});

test('the LDS context line is in every mode, level and language', () => {
  for (const language of ['en', 'auto']) {
    for (const [mode, level] of ALL_MODE_LEVELS) {
      const prompt = buildMinimalSummarizePrompt({ recentTranscript: 'x', mode, level, language });
      assert.ok(prompt.includes('Latter-day Saint (LDS) church meeting'), `${mode}/${level}/${language}`);
      assert.ok(prompt.includes('Correct only LDS terms, never a person\'s name, which stays as spoken.'), `${mode}/${level}/${language}`);
      assert.ok(prompt.includes('When the talk is about prophets, read "profit"'), `${mode}/${level}/${language}`);
      assert.ok(prompt.includes('not in ordinary use like "make a profit"'), `${mode}/${level}/${language}`);
      assert.ok(prompt.includes('"steak" or "state" in "state high council" as stake'), `${mode}/${level}/${language}`);
      assert.ok(!prompt.includes('Mr.'), `${mode}/${level}/${language}`);
      assert.ok(!prompt.includes('Deaf'), `${mode}/${level}/${language}`);
    }
  }
});

test('the prompt hash covers both languages, so a change to either one moves it', async () => {
  const { PROMPT_HASH_SAMPLE_CASES } = await import('../../../public/services/summary-prompt-minimal.js');
  assert.equal(PROMPT_HASH_SAMPLE_CASES.length, 12);
  assert.equal(PROMPT_HASH_SAMPLE_CASES.filter((entry) => entry.language === 'en').length, 6);
  assert.equal(PROMPT_HASH_SAMPLE_CASES.filter((entry) => entry.language === 'auto').length, 6);
});

test('TRANSLATE tells the model to translate brief filler literally and briefly, never explain it', () => {
  for (const [mode, level] of ALL_MODE_LEVELS) {
    const prompt = buildMinimalSummarizePrompt({ recentTranscript: 'x', mode, level, language: 'auto' });
    assert.match(prompt, /translate brief filler or a short phrase literally and briefly/i, `${mode}/${level}`);
    assert.match(prompt, /never explain it/i, `${mode}/${level}`);
  }
});

test('the priority rule tries to keep every named person and the stated reason for a change as well as scripture, droppable when there is no room', () => {
  const longText = Array.from({ length: 31 }, () => 'word').join(' ');
  for (const [mode, level] of ALL_MODE_LEVELS) {
    const prompt = buildMinimalSummarizePrompt({ recentTranscript: 'x', mode, level, maxWords: 10 });
    assert.match(prompt, /try to keep every named person and the stated reason for a\s+change/i, `${mode}/${level}`);
    assert.match(prompt, /because.*through|through.*because/i, `${mode}/${level}`);
    assert.match(prompt, /when there is room.*dropping them if the budget cannot hold them/i, `${mode}/${level}`);

    const twoStage = buildMinimalSummarizePrompt({ recentTranscript: longText, mode, level, maxWords: 10 });
    assert.match(twoStage, /two internal steps[\s\S]*try(?:ing)? to keep every named person and the\s+stated reason for a change[\s\S]*when there is room/i, `two-stage ${mode}/${level}`);
  }
});

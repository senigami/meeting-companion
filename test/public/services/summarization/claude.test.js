import test from 'node:test';
import assert from 'node:assert/strict';

import { createClaudeSummarizer } from '../../../../public/services/summarization/claude.js';

test('claude summarizer posts source metadata and returns the prompt', async () => {
  let request = null;
  const summarizer = createClaudeSummarizer({
    fetchImpl: async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        json: async () => ({ line: 'Prayer has started' })
      };
    }
  });

  const result = await summarizer.summarize({
    mode: 'prayer',
    recentTranscript: 'The opening prayer has begun.',
    visibleLines: ['Welcome everyone']
  });

  assert.equal(summarizer.id, 'claude');
  assert.equal(summarizer.label, 'Claude');
  assert.equal(result.line, 'Prayer has started');
  assert.equal(request.url, '/api/summarize');
  assert.equal(JSON.parse(request.options.body).source, 'claude');
});

// previousBlock reaches no prompt any more (#66): history carries prior context as real
// user/assistant turns instead. This driver must not forward it even if a caller still passes it.
test('claude summarizer never forwards previousBlock, even if a caller still passes it', async () => {
  let request = null;
  const summarizer = createClaudeSummarizer({
    fetchImpl: async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        json: async () => ({ line: '' })
      };
    }
  });

  await summarizer.summarize({
    mode: 'speaker',
    recentTranscript: 'The new sentence.',
    previousBlock: 'The earlier sentence.',
    visibleLines: []
  });

  assert.ok(!('previousBlock' in JSON.parse(request.options.body)));
});

// #177: same reasoning as openai.test.js -- the server is the only place that ever sees the raw
// reply before rejection, so this driver must pass its `unanswered` verdict through unchanged.
test('claude summarizer passes the server-reported `unanswered` flag through unchanged', async () => {
  const summarizer = createClaudeSummarizer({
    fetchImpl: async () => ({ ok: true, json: async () => ({ line: '', unanswered: true }) })
  });

  const result = await summarizer.summarize({ recentTranscript: 'Real spoken content.', visibleLines: [] });
  assert.equal(result.unanswered, true);
});

test('claude summarizer sends the summary style so the server can pick the prompt', async () => {
  let body = null;
  const summarizer = createClaudeSummarizer({
    fetchImpl: async (url, options) => {
      body = JSON.parse(options.body);
      return { ok: true, json: async () => ({ line: '' }) };
    }
  });
  await summarizer.summarize({ recentTranscript: 'Some words.', summaryStyle: 'simple', maxWords: 9 });
  assert.equal(body.summaryStyle, 'simple');
  assert.equal(body.source, 'claude');
});

test('claude summarizer passes the server reason and emptyReply through when no line survives', async () => {
  const summarizer = createClaudeSummarizer({
    fetchImpl: async () => ({ ok: true, json: async () => ({ line: '', reason: 'The AI sent back an empty reply. Still listening.', emptyReply: true }) })
  });
  const result = await summarizer.summarize({ recentTranscript: 'Words.', visibleLines: [] });
  assert.equal(result.line, '');
  assert.equal(result.reason, 'The AI sent back an empty reply. Still listening.');
  assert.equal(result.emptyReply, true);
});

import { aggregate, aggregateByLength, LENGTH_BANDS, variantKey, wordCount } from './metrics.js';
import { redactSecrets } from './provider.js';

const cell = (text) => String(text ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const pct = (v) => (v == null ? 'n/a' : `${(v * 100).toFixed(1)}%`);
const num = (v, digits = 2) => (v == null ? 'n/a' : Number(v).toFixed(digits));
const ms = (v) => (v == null ? 'n/a' : `${Math.round(v)}`);
const usd = (v) => (v == null ? 'n/a' : `$${v.toFixed(4)}`);

function wordSet(text) {
  return new Set((String(text).toLowerCase().match(/[a-z0-9']+/g) || []));
}

function distance(a, b) {
  const sa = wordSet(a);
  const sb = wordSet(b);
  const union = new Set([...sa, ...sb]).size;
  if (union === 0) return 0;
  let shared = 0;
  for (const w of sa) if (sb.has(w)) shared += 1;
  return 1 - shared / union;
}

function disagreements(rows, limit) {
  const byCase = new Map();
  for (const row of rows) {
    if (row.failed) continue;
    if (!byCase.has(row.caseId)) byCase.set(row.caseId, new Map());
    const cards = byCase.get(row.caseId);
    if (!cards.has(variantKey(row))) cards.set(variantKey(row), row.card);
  }
  return [...byCase.entries()]
    .map(([caseId, cards]) => {
      const list = [...cards.values()];
      let max = 0;
      for (let i = 0; i < list.length; i += 1) for (let j = i + 1; j < list.length; j += 1) max = Math.max(max, distance(list[i], list[j]));
      return { caseId, score: list.length > 1 ? max : 0 };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function renderMetricsJson(run) {
  return { config: run.config, aggregate: aggregate(run.rows), aggregateByLength: aggregateByLength(run.rows), rows: run.rows };
}

export function rowsToNdjson(rows) {
  return rows
    .flatMap((row) => row.calls.map((call) => ({
      caseId: row.caseId,
      variantId: row.variantId,
      provider: row.provider,
      model: row.model,
      rep: row.rep,
      role: call.role,
      messages: call.messages,
      rawText: call.rawText,
      usage: call.usage,
      latencyMs: call.latencyMs,
      error: call.error
    })))
    .map((line) => JSON.stringify(line))
    .join('\n');
}

export function renderMarkdown(run) {
  const { config, rows } = run;
  const cases = new Map(run.cases.map((c) => [c.id, c]));
  const agg = aggregate(rows);
  const out = [];

  out.push('# Compaction lab report', '');
  out.push(`- Date: ${config.date}`);
  out.push(`- Corpus: ${config.corpusPath} (${run.cases.length} cases)`);
  out.push(`- Variants: ${config.variants.join(', ')}`);
  out.push(`- Models: ${config.models.join(', ')}`);
  out.push(`- Reps: ${config.reps}`);
  out.push(`- App commit: ${config.head || 'unknown'}`);
  out.push(`- Prompt hash: ${config.promptHash}`, '');

  out.push('## Summary', '');
  out.push('| Variant | Model | Rows | Mean ratio | Median ratio | Must-keep micro | Must-keep macro | Ungrounded entity rate | Ungrounded words (relative) | Empty rate | Error rate | Parse-fail rate | Homophones carried | Homophones repaired | p50 ms | p90 ms | In tokens | Out tokens | Est. cost | Calls/case |');
  out.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const a of Object.values(agg)) {
    out.push(`| ${a.variantId} | ${a.model} | ${a.rows} | ${num(a.meanRatio)} | ${num(a.medianRatio)} | ${pct(a.mustKeepMicro)} | ${pct(a.mustKeepMacro)} | ${pct(a.ungroundedEntityRate)} | ${pct(a.ungroundedWordsRate)} | ${pct(a.emptyRate)} | ${pct(a.errorRate)} | ${pct(a.parseFailRate)} | ${a.homophoneCarried} | ${a.homophoneRepaired} | ${ms(a.latencyP50)} | ${ms(a.latencyP90)} | ${a.inputTokens} | ${a.outputTokens} | ${usd(a.costUsd)} | ${num(a.callsPerCase, 1)} |`);
  }
  out.push('', 'Ungrounded words is a relative metric: a fair paraphrase scores above zero. Cost uses a hand-written price table and is rough.', '');

  out.push('## By input length', '');
  const columns = ['Cases', 'Must-keep micro', 'Ungrounded entity rate', 'Empty rate', 'Median card words'];
  out.push(`| Variant | Model | ${LENGTH_BANDS.flatMap((band) => columns.map((column) => `${band.label}: ${column}`)).join(' | ')} |`);
  out.push(`|---|---|${LENGTH_BANDS.flatMap(() => columns.map(() => '---')).join('|')}|`);
  for (const a of Object.values(aggregateByLength(rows))) {
    const cells = LENGTH_BANDS.flatMap((band) => {
      const b = a.bands[band.key];
      return [b.cases, pct(b.mustKeepMicro), pct(b.ungroundedEntityRate), pct(b.emptyRate), num(b.medianCardWords, 1)];
    });
    out.push(`| ${a.variantId} | ${a.model} | ${cells.join(' | ')} |`);
  }
  out.push('');

  out.push('## Per case', '');
  const caseIds = [...new Set(rows.map((row) => row.caseId))];
  for (const id of caseIds) {
    const c = cases.get(id);
    out.push(`### ${id}`, '');
    if (c) {
      out.push(`Mode: ${c.mode}${c.speaker ? `, speaker ${c.speaker}` : ''}${c.tags?.length ? `, tags ${c.tags.join('/')}` : ''}. ${c.input ? `${wordCount(c.input)} words in.` : ''}`);
      if (c.why) out.push('', `Why in the corpus: ${c.why}`);
      out.push('', '<details><summary>Input</summary>', '', c.input, '', '</details>');
      if (c.priorCards?.length) out.push('', `Prior cards: ${c.priorCards.map((card) => `"${card}"`).join(' / ')}`);
      if (c.actualOutput !== undefined) out.push('', `What the app produced at the time: "${c.actualOutput}"`);
      out.push('');
    }
    out.push('| Variant | Model | Rep | Card | Words | Ratio | Missing must-keep | Ungrounded entities | ms | Judge |');
    out.push('|---|---|---|---|---|---|---|---|---|---|');
    for (const row of rows.filter((r) => r.caseId === id)) {
      const missing = row.metrics.mustKeep.missing.map((m) => `**${cell(m.raw)}**`).join(', ');
      const ents = row.metrics.ungroundedEntities.map((e) => `*${cell(e)}*`).join(', ');
      const shown = row.failed ? `(error: ${cell(redactSecrets(row.calls.find((call) => call.error)?.error.type))})` : (row.card || (row.skipped ? `(skipped${row.skipReason ? `: ${cell(row.skipReason)}` : ''})` : '(empty)'));
      out.push(`| ${row.variantId} | ${row.provider}:${row.model} | ${row.rep} | ${cell(shown)} | ${row.metrics.words} | ${num(row.metrics.ratio)} | ${missing} | ${ents} | ${ms(row.metrics.latencyMsTotal)} | |`);
    }
    out.push('');
  }

  out.push('## Biggest disagreements', '');
  const dis = disagreements(rows, 15);
  out.push(dis.length ? dis.map((d) => `- ${d.caseId} (word-set distance ${num(d.score)})`).join('\n') : 'None (fewer than two answered variants per case).', '');

  out.push('## Baseline cases missing a must-keep token', '');
  const baselineId = rows.find((row) => row.variantId === 'live')?.variantId;
  const lost = rows
    .filter((row) => row.variantId === baselineId && !row.failed && row.metrics.mustKeep.missing.length > 0)
    .sort((a, b) => b.metrics.mustKeep.missing.length - a.metrics.mustKeep.missing.length)
    .slice(0, 15);
  out.push(lost.length ? lost.map((row) => `- ${row.caseId}: ${row.metrics.mustKeep.missing.map((m) => m.raw).join(', ')}`).join('\n') : (baselineId ? 'None.' : 'No live variant in this run.'), '');

  out.push('## Failure ledger', '');
  const failures = rows.flatMap((row) => row.calls.filter((call) => call.error).map((call) => `- ${row.caseId} / ${row.variantId} / ${row.provider}:${row.model} / ${call.role}: ${call.error.type}: ${redactSecrets(call.error.message)}`));
  out.push(failures.length ? failures.join('\n') : 'No errors.', '');

  out.push('## What this cannot tell you', '');
  out.push('Temperature is 0.2, so one rep is one draw and two runs differ; compare variants on the same run, and raise --reps before trusting a small gap. The counts here measure retention of extractable tokens and overlap with the input. They say nothing about whether a card reads well or means the right thing: that is the Judge column, and it is yours.', '');
  return out.join('\n');
}

// Offline, deterministic measures of one card against its input. None of them judges meaning; they
// only count what code can count.
import { extractMustKeep, normalizeNumberWords, tokenPresent } from './mustkeep.js';

export function wordCount(text = '') {
  return String(text).trim().split(/\s+/).filter(Boolean).length;
}

export function compressionRatio(input, card) {
  const inWords = wordCount(input);
  return inWords === 0 ? null : wordCount(card) / inWords;
}

export function mustKeepRetention(input, card, { extra = [] } = {}) {
  const tokens = extractMustKeep(input);
  const haystack = normalizeNumberWords(input).toLowerCase();
  for (const raw of extra) {
    const norm = String(raw).trim().toLowerCase();
    // A caller-supplied token the input never contained cannot be lost by the card.
    if (norm && haystack.includes(norm)) tokens.push({ kind: 'name', raw: String(raw).trim(), norm });
  }
  const missing = tokens.filter((token) => !tokenPresent(token, card));
  const total = tokens.length;
  return { total, kept: total - missing.length, missing, rate: total === 0 ? null : (total - missing.length) / total };
}

const STOPWORDS = new Set(('a an the and or but if then so of to in on at by for from with as is are was were be been being it its this that these those ' +
  'he she they them his her their we us our you your i me my not no do does did have has had will would can could should may might ' +
  'about into than too very just also there here who whom what which when where how why all any some more most other such').split(' '));

function stem(word) {
  return word.toLowerCase().replace(/(?:ing|ed|es|ly|s)$/, '');
}

function contentWords(text) {
  return (normalizeNumberWords(text).toLowerCase().match(/[a-z][a-z'-]*/g) || [])
    .filter((word) => word.length > 2 && !STOPWORDS.has(word));
}

// Relative metric only: a paraphrase legitimately uses words the speaker did not.
export function ungroundedContentWords(input, card) {
  const known = new Set(contentWords(input).map(stem));
  const cardWords = contentWords(card);
  const words = cardWords.filter((word) => !known.has(stem(word)));
  return { words, rate: cardWords.length === 0 ? null : words.length / cardWords.length };
}

export function ungroundedEntities(input, card) {
  const inputText = normalizeNumberWords(input);
  const cardText = normalizeNumberWords(card);
  const inputWords = new Set((inputText.toLowerCase().match(/[a-z][a-z'-]*/g) || []).map(stem));
  const inputDigits = new Set(inputText.match(/\d+/g) || []);
  const entities = [];
  const tokens = [...cardText.matchAll(/[A-Za-z][A-Za-z'-]*|\d+/g)];
  tokens.forEach((m, index) => {
    const word = m[0];
    if (/^\d+$/.test(word)) {
      if (!inputDigits.has(word)) entities.push(word);
      return;
    }
    // A capital at the start of the card or of a sentence is grammar, not a name.
    const before = cardText.slice(0, m.index).trimEnd();
    if (index === 0 || before === '' || /[.!?]$/.test(before)) return;
    if (/^[A-Z]/.test(word) && !inputWords.has(stem(word))) entities.push(word);
  });
  return { entities };
}

// Known mishearings of this meeting's vocabulary. "war", "board" and "state" are left out: they are
// too often the real word. "Mr." only counts before a capitalised word, where it is a mangled "Brother".
const HOMOPHONE_PATTERNS = [
  ['steak', /\bsteak\b/i],
  ['profit', /\bprofit\b/i],
  ['profits', /\bprofits\b/i],
  ['Lehigh', /\bLehigh\b/i],
  ['Mr.', /\b[Mm][Rr]\.\s+[A-Z]/]
];

const homophonesIn = (text) => HOMOPHONE_PATTERNS.filter(([, pattern]) => pattern.test(String(text))).map(([term]) => term);

export function homophoneCarried(input, card) {
  const inCard = new Set(homophonesIn(card));
  return homophonesIn(input).filter((term) => inCard.has(term));
}

export function homophoneRepaired(input, card) {
  if (!String(card).trim()) return [];
  const inCard = new Set(homophonesIn(card));
  return homophonesIn(input).filter((term) => !inCard.has(term));
}

export function percentile(values, p) {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}

const mean = (values) => {
  const v = values.filter((x) => Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

export const variantKey = (row) => `${row.variantId} | ${row.provider}:${row.model}`;

export function aggregate(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = variantKey(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const result = {};
  for (const [key, group] of groups) {
    const answered = group.filter((row) => !row.failed);
    const withCard = answered.filter((row) => row.card);
    const mk = answered.map((row) => row.metrics.mustKeep);
    const keptSum = mk.reduce((s, m) => s + m.kept, 0);
    const totalSum = mk.reduce((s, m) => s + m.total, 0);
    const costs = group.map((row) => row.metrics.costUsd);
    result[key] = {
      variantId: group[0].variantId,
      model: `${group[0].provider}:${group[0].model}`,
      rows: group.length,
      meanRatio: mean(withCard.map((row) => row.metrics.ratio)),
      medianRatio: percentile(withCard.map((row) => row.metrics.ratio), 50),
      mustKeepMicro: totalSum === 0 ? null : keptSum / totalSum,
      mustKeepMacro: mean(mk.map((m) => m.rate)),
      ungroundedEntityRate: withCard.length ? withCard.filter((row) => row.metrics.ungroundedEntities.length > 0).length / withCard.length : null,
      ungroundedWordsRate: mean(withCard.map((row) => row.metrics.ungroundedWordsRate)),
      emptyRate: answered.length ? answered.filter((row) => !row.card).length / answered.length : null,
      errorRate: group.filter((row) => row.failed).length / group.length,
      parseFailRate: group.some((row) => row.notes && 'parseFailed' in row.notes)
        ? group.filter((row) => row.notes?.parseFailed).length / group.length
        : null,
      homophoneCarried: answered.reduce((s, row) => s + (row.metrics.homophoneCarried?.length || 0), 0),
      homophoneRepaired: answered.reduce((s, row) => s + (row.metrics.homophoneRepaired?.length || 0), 0),
      latencyP50: percentile(group.map((row) => row.metrics.latencyMsTotal), 50),
      latencyP90: percentile(group.map((row) => row.metrics.latencyMsTotal), 90),
      inputTokens: group.reduce((s, row) => s + (row.metrics.inputTokens || 0), 0),
      outputTokens: group.reduce((s, row) => s + (row.metrics.outputTokens || 0), 0),
      costUsd: costs.every((c) => c === null) ? null : costs.reduce((s, c) => s + (c || 0), 0),
      callsPerCase: mean(group.map((row) => row.calls.length))
    };
  }
  return result;
}

export const LENGTH_BANDS = [
  { key: 'under30', label: 'Under 30 words', test: (words) => words < 30 },
  { key: 'from30to60', label: '30 to 60 words', test: (words) => words >= 30 && words <= 60 },
  { key: 'over60', label: 'Over 60 words', test: (words) => words > 60 }
];

function bandStats(group) {
  const answered = group.filter((row) => !row.failed);
  const withCard = answered.filter((row) => row.card);
  const mk = answered.map((row) => row.metrics.mustKeep);
  const total = mk.reduce((s, m) => s + m.total, 0);
  return {
    cases: new Set(group.map((row) => row.caseId)).size,
    mustKeepMicro: total === 0 ? null : mk.reduce((s, m) => s + m.kept, 0) / total,
    ungroundedEntityRate: withCard.length ? withCard.filter((row) => row.metrics.ungroundedEntities.length > 0).length / withCard.length : null,
    emptyRate: answered.length ? answered.filter((row) => !row.card).length / answered.length : null,
    medianCardWords: percentile(withCard.map((row) => row.metrics.words), 50)
  };
}

// Same per-variant-and-model grouping as aggregate(), split by how long the input was.
export function aggregateByLength(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = variantKey(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const result = {};
  for (const [key, group] of groups) {
    result[key] = {
      variantId: group[0].variantId,
      model: `${group[0].provider}:${group[0].model}`,
      bands: Object.fromEntries(LENGTH_BANDS.map((band) => [band.key, bandStats(group.filter((row) => band.test(row.metrics.inputWords)))]))
    };
  }
  return result;
}

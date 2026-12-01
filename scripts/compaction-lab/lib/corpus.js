import { readFile } from 'node:fs/promises';
import { chooseSummaryLevel, isSummaryLevel } from '../../../public/services/summary-level.js';

const MODES = ['speaker', 'prayer', 'information', 'song'];
const str = (value) => (typeof value === 'string' ? value : '');
const strings = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);

// The recorded corpus carries priorCards (what was shown) and prevInputs (what was sent) as two
// separate arrays. The live call saw them as (spoken, shown) pairs, so they are zipped from the
// end: the newest input pairs with the newest card, and a card with no recorded input is dropped
// from the pairs (it still travels in priorCards for dedupe).
function pairTurns(prevInputs, priorCards) {
  const n = Math.min(prevInputs.length, priorCards.length);
  const spoken = prevInputs.slice(prevInputs.length - n);
  const shown = priorCards.slice(priorCards.length - n);
  return spoken.map((text, i) => ({ spoken: text, shown: shown[i] }));
}

export function normalizeCase(raw = {}, defaults = {}) {
  const meta = raw.meta && typeof raw.meta === 'object' ? raw.meta : {};
  const mode = MODES.includes(raw.mode) ? raw.mode : 'speaker';
  const maxWordsRaw = Number(raw.maxWords ?? meta.maxWords ?? defaults.maxWords ?? 11);
  const maxWords = Number.isFinite(maxWordsRaw) && maxWordsRaw > 0 ? Math.round(maxWordsRaw) : 11;
  const priorCards = strings(raw.priorCards);
  const prevInputs = strings(raw.prevInputs ?? raw.priorInputs ?? raw.priorInput);
  const priorTurns = Array.isArray(raw.priorTurns)
    ? raw.priorTurns
      .filter((t) => t && typeof t.spoken === 'string' && typeof t.shown === 'string')
      .map((t) => ({ spoken: t.spoken, shown: t.shown }))
    : pairTurns(prevInputs, priorCards);
  const tags = [...strings(raw.tags), ...(raw.group ? [String(raw.group)] : [])];

  return {
    id: str(raw.id) || (raw.id === undefined ? '' : String(raw.id)),
    mode,
    language: raw.language ?? defaults.language ?? 'en',
    maxWords,
    level: isSummaryLevel(raw.level) ? raw.level : chooseSummaryLevel({ cardWords: maxWords, mode }),
    speaker: str(raw.speaker) || undefined,
    input: str(raw.input),
    priorTurns,
    priorCards,
    prevInputs,
    topic: str(raw.topic) || undefined,
    glossary: strings(raw.glossary),
    tags,
    expect: raw.expect && typeof raw.expect === 'object' ? raw.expect : undefined,
    actualOutput: typeof raw.actualOutput === 'string' ? raw.actualOutput : undefined,
    why: str(raw.why) || undefined,
    source: { recording: raw.recording ?? raw.source?.recording, at: raw.at ?? raw.source?.at }
  };
}

export function validateCase(c) {
  const problems = [];
  if (!c.id) problems.push('missing id');
  if (!c.input || !c.input.trim()) problems.push('empty input');
  if (!MODES.includes(c.mode)) problems.push(`unknown mode ${c.mode}`);
  return problems;
}

export async function loadCorpus(path, defaults) {
  const parsed = JSON.parse(await readFile(path, 'utf8'));
  const list = Array.isArray(parsed) ? parsed : parsed?.cases;
  if (!Array.isArray(list)) throw new Error(`Corpus ${path} is neither an array nor { cases: [] }.`);
  const cases = list.map((raw) => normalizeCase(raw, defaults));
  const problems = cases.flatMap((c) => validateCase(c).map((p) => `${c.id || '(no id)'}: ${p}`));
  if (problems.length) throw new Error(`Corpus ${path} has invalid cases: ${problems.join('; ')}`);
  const seen = new Set();
  for (const c of cases) {
    if (seen.has(c.id)) throw new Error(`Corpus ${path} repeats case id ${c.id}.`);
    seen.add(c.id);
  }
  return { version: Number(parsed?.version) || 1, cases };
}

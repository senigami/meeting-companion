// Code-side extraction of the facts a card must not lose (numbers, times, hymns, scripture, dates,
// names, assignments). Everything is checked after number-word normalisation so "fourteen" in the
// speech and "14" on the card count as the same token.
import { SCRIPTURE_BOOKS } from './lds.js';

const UNITS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const TEENS = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const WORD_VALUE = { ...UNITS, ...TEENS, ...TENS };
const NUMBER_WORD = new RegExp(`^(?:${[...Object.keys(WORD_VALUE), 'hundred'].join('|')})$`);

const HOUR_WORDS = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';
const TENS_WORDS = 'twenty|thirty|forty|fourty|fifty';
const UNIT_WORDS = 'one|two|three|four|five|six|seven|eight|nine';
// ten is excluded as a minute word: "one ten" and "two ten" read as quantities far more often than times.
const MINUTE_WORDS = `fifteen|(?:${TENS_WORDS})(?:[- ](?:${UNIT_WORDS}))?|oh[- ](?:${UNIT_WORDS})`;
const TIME_WORDS = new RegExp(`\\b(${HOUR_WORDS})\\s+(${MINUTE_WORDS})\\b`, 'gi');

function wordsToValue(tokens) {
  let total = 0;
  let current = 0;
  for (const token of tokens) {
    if (token === 'hundred') current = (current || 1) * 100;
    else { total += current; current = WORD_VALUE[token]; }
  }
  return total + current;
}

function minuteValue(words) {
  const parts = words.toLowerCase().split(/[\s-]+/);
  if (parts[0] === 'oh') return UNITS[parts[1]];
  return parts.reduce((sum, part) => sum + (WORD_VALUE[part] ?? 0), 0);
}

export function normalizeNumberWords(text = '') {
  const withTimes = String(text).replace(TIME_WORDS, (match, hour, minutes) => {
    const mm = String(minuteValue(minutes)).padStart(2, '0');
    return `${WORD_VALUE[hour.toLowerCase()]}:${mm}`;
  });

  // Runs of number words ("two hundred fourteen", "twenty-one") collapse to digits. A lone word
  // under ten is left alone: "one of the" must not become a must-keep number.
  const tokens = withTimes.split(/(\s+|-|[,.;:!?]+)/);
  const out = [];
  for (let i = 0; i < tokens.length; i += 2) {
    const lower = tokens[i].toLowerCase();
    if (!NUMBER_WORD.test(lower)) {
      out.push(tokens[i], tokens[i + 1] ?? '');
      continue;
    }
    const run = [lower];
    let end = i;
    for (let j = i + 1; j < tokens.length; j += 2) {
      const sep = tokens[j];
      const next = (tokens[j + 1] || '').toLowerCase();
      if (/^(\s+|-)$/.test(sep) && NUMBER_WORD.test(next)) { run.push(next); end = j + 1; continue; }
      if (/^\s+$/.test(sep) && next === 'and' && run[run.length - 1] === 'hundred' && NUMBER_WORD.test((tokens[j + 3] || '').toLowerCase())) { end = j + 1; continue; }
      break;
    }
    // "twelve fourteen" is two numbers; only hundred groups and tens+unit merge.
    const merges = run.length > 1 && (run.includes('hundred') || (run.length === 2 && TENS[run[0]] && UNITS[run[1]]));
    if (merges) {
      out.push(String(wordsToValue(run)), tokens[end + 1] ?? '');
      i = end;
    } else if (run.length === 1 && WORD_VALUE[lower] >= 10) {
      out.push(String(WORD_VALUE[lower]), tokens[i + 1] ?? '');
    } else {
      out.push(tokens[i], tokens[i + 1] ?? '');
    }
  }
  return out.join('');
}

const MERIDIEM = '(?:a\\.?m\\.?|p\\.?m\\.?)';
const BOOKS = SCRIPTURE_BOOKS.join('|');
const PATTERNS = [
  ['scripture', new RegExp(`\\b((?:[1-3]\\s)?(?:${BOOKS}))\\s+(\\d{1,3})(?::(\\d{1,3}(?:\\s?[-\\u2013\\u2014]\\s?\\d{1,3})?))?`, 'gi')],
  ['time', new RegExp(`\\b(\\d{1,2}):(\\d{2})\\s*${MERIDIEM}?|\\b(\\d{1,2})\\s*${MERIDIEM}(?![a-z])|\\b(\\d{1,2})\\s+o'clock`, 'gi')],
  ['hymn', /\b(?:hymn|song|number|no\.)\s*#?\s*(\d{1,4})\b|#\s*(\d{1,4})\b/gi],
  ['date', /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi],
  ['assignment', /\b(invocation|benediction|opening prayer|closing prayer|opening hymn|closing hymn|sacrament hymn|intermediate hymn|rest hymn|musical number|youth speaker)\b/gi],
  ['name', /\b(?:Brother|Sister|Elder|President|Bishop|Pastor|Dr|Mr|Mrs)\.?\s+([A-Z][a-z]+)(?:\s+[A-Z][a-z]+)?/g],
  ['number', /(?<![\w:.])\d[\d,]*(?:\.\d+)?(?![\w:])/g]
];

export function extractMustKeep(text = '') {
  let remaining = normalizeNumberWords(text);
  const found = [];
  for (const [kind, pattern] of PATTERNS) {
    const claimed = [];
    for (const m of remaining.matchAll(pattern)) {
      const raw = m[0].trim();
      let norm;
      if (kind === 'scripture') norm = `${m[1].toLowerCase().replace(/\s+/g, ' ')} ${m[2]}${m[3] ? `:${m[3].replace(/\s/g, '').replace(/[–—]/g, '-')}` : ''}`;
      else if (kind === 'time') norm = m[1] ? `${Number(m[1])}:${m[2]}` : `${Number(m[3] || m[4])}:00`;
      else if (kind === 'hymn') norm = String(Number(m[1] || m[2]));
      else if (kind === 'date') norm = `${m[1].slice(0, 3).toLowerCase()} ${Number(m[2])}`;
      else if (kind === 'name') norm = m[1].toLowerCase();
      else if (kind === 'number') norm = raw.replace(/,/g, '');
      else norm = raw.toLowerCase();
      found.push({ kind, raw, norm });
      claimed.push([m.index, m.index + m[0].length]);
    }
    // Spans a more specific kind already claimed are blanked so "John 14:26" is not also two numbers.
    for (const [from, to] of claimed) remaining = remaining.slice(0, from) + ' '.repeat(to - from) + remaining.slice(to);
  }
  return found;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function tokenPresent(token, haystack = '') {
  const h = normalizeNumberWords(haystack).toLowerCase().replace(/[–—]/g, '-');
  switch (token.kind) {
    case 'number': return new RegExp(`(?<![\\w:.])${esc(token.norm)}(?![\\w:])`).test(h.replace(/(\d),(\d)/g, '$1$2'));
    case 'hymn': return new RegExp(`(?<!\\d)${esc(token.norm)}(?!\\d)`).test(h);
    case 'time': {
      const [hour, mm] = token.norm.split(':');
      if (mm !== '00') return new RegExp(`\\b0?${hour}:${mm}\\b`).test(h);
      return new RegExp(`\\b0?${hour}(?::00)?\\s*(?:${MERIDIEM}|o'clock)|\\b0?${hour}:00\\b`).test(h);
    }
    case 'scripture': return h.replace(/\s*-\s*/g, '-').replace(/\s+/g, ' ').includes(token.norm);
    case 'date': {
      const [mon, day] = token.norm.split(' ');
      return new RegExp(`\\b${mon}[a-z]*\\.?\\s+0?${day}(?:st|nd|rd|th)?\\b`).test(h);
    }
    case 'name': return new RegExp(`\\b${esc(token.norm)}\\b`).test(h);
    default: return h.includes(token.norm);
  }
}

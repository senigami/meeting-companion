// The program list (who speaks, in what mode). Only names and modes are kept in this browser;
// transcript text, cards and source text never go near it.
export const PROGRAM_MODES = ['speaker', 'information', 'song', 'prayer'];
export const MAX_PROGRAM_ENTRIES = 100;
const MAX_NAME_LENGTH = 120;

export function parseStoredProgram(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => ({
      name: typeof entry.name === 'string' ? entry.name.slice(0, MAX_NAME_LENGTH) : '',
      mode: PROGRAM_MODES.includes(entry.mode) ? entry.mode : 'speaker'
    }))
    .slice(0, MAX_PROGRAM_ENTRIES);
}

export function moveProgramEntry(entries, index, offset) {
  const list = Array.isArray(entries) ? entries : [];
  const target = index + offset;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return list;
  const next = [...list];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

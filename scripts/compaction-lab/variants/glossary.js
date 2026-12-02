import { liveMessages } from '../lib/live-pipeline.js';
import { SCRIPTURE_BOOKS, CHURCH_TERMS } from '../lib/lds.js';
import { runPlain } from './live.js';

export function glossaryBlock(c) {
  const names = [...new Set(c.glossary || [])];
  return [
    'Spelling glossary for speech-recognition mistakes. Use a listed spelling only when a word in the Text is a close sound-alike of it; otherwise leave the word as heard.',
    `Scripture books: ${SCRIPTURE_BOOKS.join(', ')}.`,
    `Church terms: ${CHURCH_TERMS.join(', ')}.`,
    ...(names.length ? [`Names in this meeting: ${names.join(', ')}.`] : [])
  ].join('\n');
}

export default {
  id: 'glossary',
  label: 'Production call plus an LDS spelling glossary block',
  run: (c, env) => {
    const [system, ...rest] = liveMessages(c);
    return runPlain(c, env, [{ ...system, content: `${system.content}\n\n${glossaryBlock(c)}` }, ...rest]);
  }
};

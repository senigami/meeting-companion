import { structuredCall, structuredResult } from '../lib/structured.js';

export default {
  id: 'struct-topic-operator',
  label: 'keep-structured plus the speaker name and the operator-typed topic when the case has them',
  run: async (c, env) => {
    const lines = [];
    if (c.speaker) lines.push(`The speaker is ${c.speaker}.`);
    if (c.topic) lines.push(`Topic of this talk, typed by the operator: ${c.topic}`);
    // Context for reading the Text, not material for the card: the existing no-fabrication rule stays in force.
    const context = lines.length
      ? `${lines.join('\n')}\nUse this only to interpret the Text. If the Text does not say it, leave it off the card.`
      : '';
    return structuredResult(c, await structuredCall(c, env, { context }), { hadOperatorContext: lines.length > 0 });
  }
};

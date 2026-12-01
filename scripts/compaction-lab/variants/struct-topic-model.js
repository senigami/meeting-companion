import { structuredCall, structuredResult, parseStructured } from '../lib/structured.js';

const contextFor = (topic) => `Current topic, kept by you across turns${topic ? `: ${topic}` : ': none yet'}\nUse it only to interpret the Text. If the Text does not say it, leave it off the card.`;

export default {
  id: 'struct-topic-model',
  label: 'keep-structured plus a model-kept topic, seeded by replaying the case\'s prior input turns',
  run: async (c, env) => {
    let topic = '';
    const seedCalls = [];
    const trail = [];
    // Replay the earlier turns oldest first, each with only the turns before it as history.
    for (let i = 0; i < c.priorTurns.length; i += 1) {
      const turn = c.priorTurns[i];
      const seedCase = { ...c, input: turn.spoken, priorTurns: c.priorTurns.slice(0, i) };
      const { call, parsed } = await structuredCall(seedCase, env, { role: `seed-${i}`, context: contextFor(topic), withTopic: true });
      seedCalls.push(call);
      if (typeof parsed?.topic === 'string' && parsed.topic.trim()) topic = parsed.topic.trim();
      trail.push(topic);
    }
    const final = await structuredCall(c, env, { context: contextFor(topic), withTopic: true });
    const finalTopic = parseStructured(final.call.rawText)?.topic;
    return structuredResult(c, final, { topicTrail: trail, topicIn: topic, topicOut: typeof finalTopic === 'string' ? finalTopic : null }, seedCalls);
  }
};

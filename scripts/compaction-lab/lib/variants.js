import live from '../variants/live.js';
import live2stage from '../variants/live-2stage.js';
import keepStructured from '../variants/keep-structured.js';
import structTopicOperator from '../variants/struct-topic-operator.js';
import structTopicModel from '../variants/struct-topic-model.js';
import glossary from '../variants/glossary.js';
import plainVariants from '../variants/plain.js';

export const VARIANTS = new Map();

export function registerVariant(variant) {
  if (VARIANTS.has(variant.id)) throw new Error(`Variant ${variant.id} is already registered.`);
  VARIANTS.set(variant.id, variant);
}

[live, live2stage, keepStructured, structTopicOperator, structTopicModel, glossary, ...plainVariants].forEach(registerVariant);

// "all" stays the original six so existing runs keep their size and cost; "plain" is the new six.
const PLAIN_IDS = plainVariants.map((v) => v.id);
const ALL_IDS = [...VARIANTS.keys()].filter((id) => !PLAIN_IDS.includes(id));

// Accepts 'all', 'plain', or a list of ids in which either shorthand may appear.
export function getVariants(ids = 'all') {
  const tokens = typeof ids === 'string' ? [ids] : ids;
  const expanded = [...new Set(tokens.flatMap((id) => (id === 'all' ? ALL_IDS : id === 'plain' ? PLAIN_IDS : [id])))];
  return expanded.map((id) => {
    const variant = VARIANTS.get(id);
    if (!variant) throw new Error(`Unknown variant "${id}". Known: ${[...VARIANTS.keys()].join(', ')}, plus the shorthands all and plain.`);
    return variant;
  });
}

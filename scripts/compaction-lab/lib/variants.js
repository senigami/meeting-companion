import live from '../variants/live.js';
import live2stage from '../variants/live-2stage.js';
import keepStructured from '../variants/keep-structured.js';
import structTopicOperator from '../variants/struct-topic-operator.js';
import structTopicModel from '../variants/struct-topic-model.js';
import glossary from '../variants/glossary.js';

export const VARIANTS = new Map();

export function registerVariant(variant) {
  if (VARIANTS.has(variant.id)) throw new Error(`Variant ${variant.id} is already registered.`);
  VARIANTS.set(variant.id, variant);
}

[live, live2stage, keepStructured, structTopicOperator, structTopicModel, glossary].forEach(registerVariant);

export function getVariants(ids = 'all') {
  if (ids === 'all') return [...VARIANTS.values()];
  return ids.map((id) => {
    const variant = VARIANTS.get(id);
    if (!variant) throw new Error(`Unknown variant "${id}". Known: ${[...VARIANTS.keys()].join(', ')}.`);
    return variant;
  });
}

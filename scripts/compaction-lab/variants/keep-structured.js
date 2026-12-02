import { structuredCall, structuredResult } from '../lib/structured.js';

export default {
  id: 'keep-structured',
  label: 'One JSON call: keep list + card + skip + confidence, keep items verified in code',
  run: async (c, env) => structuredResult(c, await structuredCall(c, env))
};

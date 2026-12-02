import { liveMessages } from '../lib/live-pipeline.js';
import { runPlain } from './live.js';

export default {
  id: 'live-2stage',
  label: 'Production call with the long-input two-step clause removed (production now includes it above 30 words)',
  run: (c, env) => runPlain(c, env, liveMessages(c, { dropTwoStage: true }))
};

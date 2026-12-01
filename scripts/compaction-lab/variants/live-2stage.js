import { liveMessages } from '../lib/live-pipeline.js';
import { runPlain } from './live.js';

export default {
  id: 'live-2stage',
  label: 'Production call with the two-stage clause restored for inputs over 30 words',
  run: (c, env) => runPlain(c, env, liveMessages(c, { restoreTwoStage: true }))
};

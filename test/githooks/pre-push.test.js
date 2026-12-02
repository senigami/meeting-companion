import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Runs the hook's own variable-clearing loop, lifted out of the file, in a clean shell that starts
// with the variables git exports to hooks (and the digit-suffixed ones it can add).
const hook = readFileSync(new URL('../../.githooks/pre-push', import.meta.url), 'utf8');
const loop = hook.match(/for var in [\s\S]*?\ndone\n/)?.[0];

test('the pre-push hook clears every GIT_ variable before the tests run, digit-suffixed ones included', () => {
  assert.ok(loop, 'the loop is in the hook');
  const out = execFileSync('bash', ['-c', `${loop}\nenv | grep -c '^GIT_' || true`], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      GIT_DIR: '/nowhere', GIT_WORK_TREE: '/nowhere', GIT_INDEX_FILE: '/nowhere', GIT_PREFIX: '',
      GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'Test'
    }
  });
  assert.equal(out.trim(), '0');
});

test('the loop runs after the repo root is found and before npm test', () => {
  assert.ok(hook.indexOf('git rev-parse --show-toplevel') < hook.indexOf(loop));
  assert.ok(hook.indexOf(loop) < hook.indexOf('\nnpm test\n'));
});

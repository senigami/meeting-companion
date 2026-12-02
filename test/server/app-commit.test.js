import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { resolveAppCommit } from '../../server/app-commit.js';

// Hooks export GIT_DIR and friends. Inherited, they point `git init` and `git config` at the real
// repo, so every variable git sets is dropped before any child process runs.
function cleanGitEnv() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith('GIT_')) env[key] = value;
  }
  return env;
}

// resolveAppCommit spawns git with the inherited env too. Each test file runs in its own process,
// so clearing it here cannot leak into other files.
for (const key of Object.keys(process.env)) {
  if (key.startsWith('GIT_')) delete process.env[key];
}

function makeRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), 'app-commit-test-'));
  const env = cleanGitEnv();
  const run = (...args) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  run('init', '-q');
  run('config', '--local', 'user.email', 'test@example.com');
  run('config', '--local', 'user.name', 'Test');
  writeFileSync(path.join(dir, 'a.txt'), 'one\n', 'utf8');
  run('add', 'a.txt');
  run('commit', '-qm', 'first');
  return { dir, run };
}

test('a clean checkout resolves to the bare commit hash', () => {
  const { dir, run } = makeRepo();
  const head = run('rev-parse', 'HEAD').trim();
  assert.equal(resolveAppCommit(dir), head);
});

test('the test repo is built with git variables removed, so a hook environment cannot redirect it', () => {
  const saved = process.env.GIT_DIR;
  process.env.GIT_DIR = path.join(tmpdir(), 'app-commit-should-never-be-used');
  try {
    const { dir, run } = makeRepo();
    assert.equal(run('rev-parse', '--show-toplevel').trim(), realpathSync(dir));
  } finally {
    if (saved === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = saved;
  }
});

test('a working tree with uncommitted changes is marked -dirty, so a recording cannot claim a provenance it does not have (issue #4)', () => {
  const { dir, run } = makeRepo();
  const head = run('rev-parse', 'HEAD').trim();
  writeFileSync(path.join(dir, 'a.txt'), 'two\n', 'utf8');
  assert.equal(resolveAppCommit(dir), `${head}-dirty`);
});

test('an untracked file also counts as dirty', () => {
  const { dir, run } = makeRepo();
  const head = run('rev-parse', 'HEAD').trim();
  writeFileSync(path.join(dir, 'b.txt'), 'new\n', 'utf8');
  assert.equal(resolveAppCommit(dir), `${head}-dirty`);
});

test('a directory that is not a git checkout resolves to "unknown", never an empty string or a throw', () => {
  const notARepo = mkdtempSync(path.join(tmpdir(), 'app-commit-nogit-'));
  assert.equal(resolveAppCommit(notARepo), 'unknown');
});

#!/usr/bin/env node

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

test('lint script syntax-checks JavaScript sources', () => {
  const result = spawnSync(process.execPath, [join(REPO, 'scripts', 'lint.js')], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 30000
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Lint passed/);
});

test('packed-tarball smoke script is present for CI', () => {
  const result = spawnSync(process.execPath, ['--check', join(REPO, 'test', 'e2e_pack_smoke.js')], {
    encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.stderr);
});

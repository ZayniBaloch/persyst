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

test('Windows smoke quoting keeps spaces and non-ASCII path segments intact', async () => {
  const { quoteWinArg, removeTree } = await import('./e2e_pack_smoke.js');
  assert.equal(quoteWinArg('npx.cmd'), 'npx.cmd');
  assert.equal(quoteWinArg('scopekeep smoke 测试'), '"scopekeep smoke 测试"');
  assert.equal(quoteWinArg('say "hello"'), '"say \\"hello\\""');

  const { mkdtempSync, writeFileSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'scopekeep cleanup 测试 '));
  writeFileSync(join(dir, 'lock.txt'), 'ok');
  removeTree(dir);
  assert.equal(existsSync(dir), false);
});

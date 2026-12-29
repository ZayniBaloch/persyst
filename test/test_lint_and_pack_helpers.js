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

test('#78/#83/#85 CI workflow isolates dispatch/tag concurrency, blocks on macOS, pins runners, and gates publish on full matrix', async () => {
  const { readFileSync } = await import('node:fs');
  const ci = readFileSync(join(REPO, '.github', 'workflows', 'ci.yml'), 'utf8');

  assert.match(ci, /^concurrency:\r?\n(?:\s*#.*\r?\n)*\s+group:\s+ci-\$\{\{\s*github\.workflow\s*\}\}-.*github\.run_id.*github\.ref.*\r?\n\s+cancel-in-progress:\s+\$\{\{\s*github\.event_name == 'pull_request'\s*\}\}/m);
  assert.doesNotMatch(ci, /continue-on-error:\s*true/, 'macOS CI must be blocking, not continue-on-error');
  assert.match(ci, /macos-15/);
  assert.match(ci, /macos-15-intel/);
  assert.match(ci, /max-parallel:\s*\d+/);
  assert.match(ci, /needs:\s*\[test,\s*test-macos,\s*npm-compat,\s*docker,\s*restricted-env,\s*abi-mismatch,\s*editor-launch-matrix\]/);

  // Every job must declare timeout-minutes.
  const jobsSection = ci.split(/\r?\njobs:\r?\n/)[1] || '';
  const jobBlocks = jobsSection.split(/\r?\n  (?=[a-z0-9-]+:\r?\n)/);
  assert.ok(jobBlocks.length >= 6, `expected >= 6 CI jobs, found ${jobBlocks.length}`);
  for (const block of jobBlocks) {
    const nameMatch = block.trim().match(/^([a-z0-9-]+):/);
    if (!nameMatch) continue;
    assert.match(block, /timeout-minutes:\s*\d+/, `CI job "${nameMatch[1]}" must define timeout-minutes`);
  }
});

#!/usr/bin/env node

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_JS = join(REPO, 'index.js');

function runCli(args, cwd, env = {}) {
  return spawnSync(process.execPath, [INDEX_JS, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 45000,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
      ...env
    }
  });
}

test('doctor prints a pass/fail table covering required preflight checks', () => {
  const ws = mkdtempSync(join(tmpdir(), 'scopekeep-doctor-ws-'));
  const home = mkdtempSync(join(tmpdir(), 'scopekeep-doctor-home-'));
  spawnSync('git', ['init', '-q'], { cwd: ws });

  const result = runCli(['doctor'], ws, {
    HOME: home,
    USERPROFILE: home,
    SCOPEKEEP_DIR: join(home, '.scopekeep'),
    SCOPEKEEP_WORKSPACE_ROOT: ws,
    SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
  });

  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  for (const label of [
    'Node.js',
    'npm',
    'git',
    'Data dir write',
    'Native SQLite',
    'sqlite-vec',
    'Editors detected',
    'VS Code MCP',
    'Cursor MCP',
    'Claude Code MCP',
    'Git post-commit hook',
    'MCP server startup'
  ]) {
    assert.match(result.stdout, new RegExp(label));
  }
  assert.match(result.stdout, /Ready/);
  assert.match(result.stdout, /MCP server startup\s+stdio initialize \+ tools\/list returned \d+ tool/);
});

test('doctor --json emits machine-readable checks and doctor --help exits 0', () => {
  const ws = mkdtempSync(join(tmpdir(), 'scopekeep-doctor-json-'));
  const home = mkdtempSync(join(tmpdir(), 'scopekeep-doctor-json-home-'));

  const help = runCli(['doctor', '--help'], ws, {
    HOME: home,
    USERPROFILE: home,
    SCOPEKEEP_DIR: join(home, '.scopekeep'),
    SCOPEKEEP_WORKSPACE_ROOT: ws
  });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /Usage: scopekeep doctor \[--json\]/);
  assert.match(help.stdout, /scopekeep doctor --json/);

  const result = runCli(['doctor', '--json'], ws, {
    HOME: home,
    USERPROFILE: home,
    SCOPEKEEP_DIR: join(home, '.scopekeep'),
    SCOPEKEEP_WORKSPACE_ROOT: ws,
    SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.ok, true);
  assert.equal(payload.failures, 0);
  assert.ok(Array.isArray(payload.checks));
  assert.ok(payload.checks.some(check => check.label === 'MCP server startup' && check.state === 'PASS'));
  assert.ok(payload.checks.every(check => ['PASS', 'WARN', 'FAIL'].includes(check.state)));
});

test('doctor exits non-zero and prints a fix when VS Code MCP JSON is invalid', () => {
  const ws = mkdtempSync(join(tmpdir(), 'scopekeep-doctor-bad-vscode-'));
  const home = mkdtempSync(join(tmpdir(), 'scopekeep-doctor-bad-home-'));
  mkdirSync(join(ws, '.vscode'), { recursive: true });
  writeFileSync(join(ws, '.vscode', 'mcp.json'), '{ not json', 'utf8');

  const result = runCli(['doctor'], ws, {
    HOME: home,
    USERPROFILE: home,
    SCOPEKEEP_DIR: join(home, '.scopekeep'),
    SCOPEKEEP_WORKSPACE_ROOT: ws,
    SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /FAIL\s+VS Code MCP/);
  assert.match(result.stdout, /invalid JSON/);
  assert.match(result.stdout, /fix: Re-run `scopekeep init --mcp=vscode`/);
});

test('doctor fails Cursor config that is present but invalid JSON', () => {
  const ws = mkdtempSync(join(tmpdir(), 'scopekeep-doctor-bad-cursor-'));
  const home = mkdtempSync(join(tmpdir(), 'scopekeep-doctor-bad-cursor-home-'));
  mkdirSync(join(home, '.cursor'), { recursive: true });
  writeFileSync(join(home, '.cursor', 'mcp.json'), '{ nope', 'utf8');

  const result = runCli(['doctor', '--json'], ws, {
    HOME: home,
    USERPROFILE: home,
    SCOPEKEEP_DIR: join(home, '.scopekeep'),
    SCOPEKEEP_WORKSPACE_ROOT: ws,
    SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
  });
  assert.notEqual(result.status, 0);
  const payload = JSON.parse(result.stdout);
  const cursor = payload.checks.find(check => check.label === 'Cursor MCP');
  assert.equal(cursor.state, 'FAIL');
  assert.match(cursor.detail, /invalid JSON/);
  assert.match(cursor.fix, /init --mcp=cursor/);
});

test('init runs doctor automatically after a successful setup', () => {
  const ws = mkdtempSync(join(tmpdir(), 'scopekeep-doctor-init-'));
  const home = mkdtempSync(join(tmpdir(), 'scopekeep-doctor-init-home-'));
  spawnSync('git', ['init', '-q'], { cwd: ws });

  const result = runCli(['init', '--mcp=vscode', '--minimal'], ws, {
    HOME: home,
    USERPROFILE: home,
    SCOPEKEEP_DIR: join(home, '.scopekeep'),
    SCOPEKEEP_WORKSPACE_ROOT: ws,
    SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.equal(existsSync(join(ws, '.vscode', 'mcp.json')), true);
  assert.match(result.stdout, /Setup complete/);
  assert.match(result.stdout, /ScopeKeep doctor/);
  assert.match(result.stdout, /MCP server startup/);
  const vscode = JSON.parse(readFileSync(join(ws, '.vscode', 'mcp.json'), 'utf8'));
  assert.ok(vscode.servers.scopekeep);
});

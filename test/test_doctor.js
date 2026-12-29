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
    'SQLite driver',
    'Vector backend',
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
  assert.ok(payload.checks.every(check => ['PASS', 'INFO', 'WARN', 'FAIL'].includes(check.state)));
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

test('#77 fresh HOME init + doctor has 0 warnings for undetected editors, agrees on git hook, and logs .agents/AGENTS.md', () => {
  const ws = mkdtempSync(join(tmpdir(), 'scopekeep-first-run-ws-'));
  const home = mkdtempSync(join(tmpdir(), 'scopekeep-first-run-home-'));
  spawnSync('git', ['init', '-q'], { cwd: ws });

  const env = {
    NODE_ENV: 'production',
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, 'AppData', 'Roaming'),
    SCOPEKEEP_DIR: join(home, '.scopekeep'),
    SCOPEKEEP_WORKSPACE_ROOT: ws
  };

  const initRes = runCli(['init', '--no-ingest'], ws, env);
  assert.equal(initRes.status, 0, `${initRes.stdout}\n${initRes.stderr}`);
  assert.match(initRes.stdout, /Created \.agents\/AGENTS\.md/, `init must log .agents/AGENTS.md:\n${initRes.stdout}`);
  assert.doesNotMatch(initRes.stdout, /Created AGENTS\.md/);
  assert.equal(existsSync(join(ws, '.agents', 'AGENTS.md')), true);
  assert.match(initRes.stdout, /Configured Git post-commit hook/);

  const docRes = runCli(['doctor', '--json'], ws, env);
  assert.equal(docRes.status, 0, `${docRes.stdout}\n${docRes.stderr}`);
  const payload = JSON.parse(docRes.stdout);
  assert.equal(payload.ok, true);
  assert.equal(payload.failures, 0);

  // Git post-commit hook installed by init must be PASS in doctor.
  const hookCheck = payload.checks.find(c => c.label === 'Git post-commit hook');
  assert.equal(hookCheck?.state, 'PASS', JSON.stringify(hookCheck));

  // Every editor check after init must be PASS (if detected & configured) or INFO (if undetected) — never WARN/FAIL.
  for (const label of ['VS Code MCP', 'Cursor MCP', 'Claude Code MCP', 'Claude Desktop', 'Continue MCP', 'Gemini MCP', 'Aider MCP', 'Claude compaction']) {
    const check = payload.checks.find(c => c.label === label);
    assert.ok(['PASS', 'INFO'].includes(check?.state), `${label} should be PASS or INFO after init, got: ${JSON.stringify(check)}`);
    assert.equal(check?.fix, '', `${label} PASS/INFO row must not print a fix line`);
  }

  // Missing/undetected editors must be INFO when doctor runs directly on a fresh HOME.
  const freshHome = mkdtempSync(join(tmpdir(), 'scopekeep-undetected-home-'));
  const freshWs = mkdtempSync(join(tmpdir(), 'scopekeep-undetected-ws-'));
  const directDoc = runCli(['doctor', '--json'], freshWs, {
    HOME: freshHome,
    USERPROFILE: freshHome,
    APPDATA: join(freshHome, 'AppData', 'Roaming'),
    SCOPEKEEP_DIR: join(freshHome, '.scopekeep'),
    SCOPEKEEP_WORKSPACE_ROOT: freshWs,
    SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
  });
  assert.equal(directDoc.status, 0, `${directDoc.stdout}\n${directDoc.stderr}`);
  const directPayload = JSON.parse(directDoc.stdout);
  for (const label of ['Claude Code MCP', 'Claude Desktop', 'Continue MCP', 'Gemini MCP', 'Aider MCP', 'Claude compaction']) {
    const check = directPayload.checks.find(c => c.label === label);
    assert.equal(check?.state, 'INFO', `${label} should be INFO when undetected, got: ${JSON.stringify(check)}`);
    assert.equal(check?.fix, '');
  }
  const directCursor = directPayload.checks.find(c => c.label === 'Cursor MCP');
  assert.ok(['INFO', 'WARN'].includes(directCursor?.state), JSON.stringify(directCursor));
  assert.doesNotMatch(directCursor?.fix || '', /broken/i);
  const directVscode = directPayload.checks.find(c => c.label === 'VS Code MCP');
  assert.ok(['INFO', 'WARN'].includes(directVscode?.state), JSON.stringify(directVscode));
  assert.doesNotMatch(directVscode?.fix || '', /broken/i);

  // Fresh HOME init + doctor must finish with 0 warnings.
  assert.equal(payload.warnings, 0, `expected 0 warnings on fresh HOME, got ${payload.warnings}: ${JSON.stringify(payload.checks.filter(c => c.state === 'WARN'))}`);
});

test('#77 detected but unconfigured editor warns with not-configured wording (never broken)', () => {
  const ws = mkdtempSync(join(tmpdir(), 'scopekeep-detected-ws-'));
  const home = mkdtempSync(join(tmpdir(), 'scopekeep-detected-home-'));
  mkdirSync(join(home, '.cursor'), { recursive: true });

  const docRes = runCli(['doctor', '--json'], ws, {
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, 'AppData', 'Roaming'),
    SCOPEKEEP_DIR: join(home, '.scopekeep'),
    SCOPEKEEP_WORKSPACE_ROOT: ws,
    SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
  });
  assert.equal(docRes.status, 0, `${docRes.stdout}\n${docRes.stderr}`);
  const payload = JSON.parse(docRes.stdout);
  const cursor = payload.checks.find(c => c.label === 'Cursor MCP');
  assert.equal(cursor?.state, 'WARN');
  assert.match(cursor?.detail || '', /not configured/);
  assert.doesNotMatch(cursor?.fix || '', /broken/i);
  assert.match(cursor?.fix || '', /scopekeep init --mcp=cursor/);
});

test('#77 compact hook HTTP-to-stdio fallback is silent on stderr unless SCOPEKEEP_DEBUG=1', () => {
  const ws = mkdtempSync(join(tmpdir(), 'scopekeep-hook-quiet-ws-'));
  const home = mkdtempSync(join(tmpdir(), 'scopekeep-hook-quiet-home-'));
  const hookPath = join(REPO, 'hooks', 'persyst-hook.js');
  const payload = JSON.stringify({
    hook_event_name: 'SessionStart',
    source: 'compact',
    cwd: ws,
    session_id: 'quiet-fallback-test'
  });
  const baseEnv = {
    ...process.env,
    NODE_ENV: 'production',
    HOME: home,
    USERPROFILE: home,
    SCOPEKEEP_DIR: join(home, '.scopekeep'),
    SCOPEKEEP_WORKSPACE_ROOT: ws,
    SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
    SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
    // Point at an unused loopback port so HTTP gateway fails with ECONNREFUSED and falls back to stdio.
    SCOPEKEEP_PORT: '1'
  };
  delete baseEnv.SCOPEKEEP_HOOK_DISABLE_HTTP;
  delete baseEnv.SCOPEKEEP_DEBUG;
  delete baseEnv.PERSYST_DEBUG;

  const quietRun = spawnSync(process.execPath, [hookPath], {
    cwd: ws,
    input: payload,
    encoding: 'utf8',
    timeout: 30000,
    env: baseEnv
  });
  assert.equal(quietRun.status, 0, quietRun.stderr);
  assert.equal(quietRun.stderr.trim(), '', `normal compact fallback must not write stderr, got: ${quietRun.stderr}`);

  const debugRun = spawnSync(process.execPath, [hookPath], {
    cwd: ws,
    input: payload,
    encoding: 'utf8',
    timeout: 30000,
    env: { ...baseEnv, SCOPEKEEP_DEBUG: '1' }
  });
  assert.equal(debugRun.status, 0, debugRun.stderr);
  assert.match(debugRun.stderr, /HTTP Gateway call failed.*Falling back to stdio client/);
});

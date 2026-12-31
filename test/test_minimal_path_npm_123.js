#!/usr/bin/env node

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_JS = join(REPO, 'index.js');
const TEMP_RM_OPTS = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };

function resolveHostBinary(name) {
  const finder = process.platform === 'win32' ? 'where' : 'which';
  const res = spawnSync(finder, [name], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  if (res.status !== 0) return null;
  const first = String(res.stdout || '').trim().split(/\r?\n/).find(Boolean);
  return first ? first.trim() : null;
}

/**
 * Build an isolated PATH that contains `node` and `git`, but NO `npm`.
 */
function makeNoNpmEnv(base) {
  const home = join(base, 'home');
  const ws = join(base, 'ws');
  const fakeBin = join(base, 'bin-no-npm');
  mkdirSync(home, { recursive: true });
  mkdirSync(ws, { recursive: true });
  mkdirSync(fakeBin, { recursive: true });

  const gitBin = resolveHostBinary('git');

  let testPath;
  if (process.platform === 'win32') {
    // Copy/shim only git + System32 without npm.cmd
    // On Windows node.exe and npm.cmd often live in the same dir, so create a
    // clean directory containing only a node.exe link/shim and git's dir.
    const nodeLink = join(fakeBin, 'node.exe');
    try {
      symlinkSync(process.execPath, nodeLink);
    } catch (_) {
      writeFileSync(join(fakeBin, 'node.cmd'), `@"${process.execPath}" %*\r\n`, 'utf8');
    }
    const dirs = [
      fakeBin,
      gitBin ? dirname(gitBin) : null,
      join(process.env.SystemRoot || 'C:\\Windows', 'System32')
    ].filter(Boolean);
    testPath = [...new Set(dirs)].join(delimiter);
  } else {
    symlinkSync(process.execPath, join(fakeBin, 'node'));
    if (gitBin && existsSync(gitBin)) {
      symlinkSync(gitBin, join(fakeBin, 'git'));
    }
    testPath = fakeBin;
  }

  return {
    home,
    ws,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
      HOME: home,
      USERPROFILE: home,
      APPDATA: join(home, 'AppData', 'Roaming'),
      SCOPEKEEP_DIR: join(home, '.scopekeep'),
      SCOPEKEEP_WORKSPACE_ROOT: ws,
      SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
      PATH: testPath
    }
  };
}

function runCli(args, cwd, env) {
  return spawnSync(process.execPath, [INDEX_JS, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 60000,
    env
  });
}

test('#123/#124 minimal PATH without npm: init exits 0 with WARN and clear summary when configs & MCP startup succeed', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-123-nonpm-'));
  const { ws, env } = makeNoNpmEnv(base);
  try {
    const initRes = runCli(['init', '--mcp=vscode', '--minimal'], ws, env);
    assert.equal(initRes.status, 0, `expected exit 0 without npm, got ${initRes.status}:\n${initRes.stdout}\n${initRes.stderr}`);
    assert.ok(existsSync(join(ws, '.vscode', 'mcp.json')), '.vscode/mcp.json must be written');
    assert.ok(existsSync(join(ws, '.mcp.json')), '.mcp.json must be written');
    assert.match(initRes.stdout, /Setup succeeded: configs were written and the ScopeKeep MCP server is ready/);
    assert.match(initRes.stdout, /Optional: `npm` was not found on PATH/);

    const docRes = runCli(['doctor', '--json'], ws, env);
    assert.equal(docRes.status, 0, `doctor --json must exit 0 when only npm is missing:\n${docRes.stdout}\n${docRes.stderr}`);
    const doc = JSON.parse(docRes.stdout);
    assert.equal(doc.ok, true);
    assert.equal(doc.failures, 0);
    const npmCheck = doc.checks.find(c => c.label === 'npm');
    assert.ok(npmCheck && npmCheck.state === 'WARN', `expected npm check WARN, got: ${JSON.stringify(npmCheck)}`);
    assert.ok(npmCheck.fix && npmCheck.fix.length > 0, 'npm WARN should include guidance');
    const mcpCheck = doc.checks.find(c => c.label === 'MCP server startup');
    assert.ok(mcpCheck && mcpCheck.state === 'PASS', `expected MCP server startup PASS, got: ${JSON.stringify(mcpCheck)}`);
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#123 minimal PATH without npm: real config-write failure still exits non-zero', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-123-fail-'));
  const { ws, env } = makeNoNpmEnv(base);
  try {
    mkdirSync(join(ws, '.vscode'), { recursive: true });
    const broken = '{ invalid json';
    writeFileSync(join(ws, '.vscode', 'mcp.json'), broken, 'utf8');

    const initRes = runCli(['init', '--mcp=vscode', '--minimal'], ws, env);
    assert.notEqual(initRes.status, 0, 'corrupt config write failure must still exit non-zero');
    assert.equal(readFileSync(join(ws, '.vscode', 'mcp.json'), 'utf8'), broken, 'corrupt file must be left unchanged');
    assert.doesNotMatch(initRes.stdout, /Setup succeeded: configs were written/);
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

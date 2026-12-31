#!/usr/bin/env node

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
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

function makeIsolatedEnv(base, { homeName = 'home', wsName = 'ws' } = {}) {
  const home = join(base, homeName);
  const ws = join(base, wsName);
  const fakeBin = join(base, 'bin');
  mkdirSync(home, { recursive: true });
  mkdirSync(ws, { recursive: true });
  mkdirSync(fakeBin, { recursive: true });

  const nodeBinDir = dirname(process.execPath);
  const gitBin = resolveHostBinary('git');
  const npmBin = resolveHostBinary(process.platform === 'win32' ? 'npm.cmd' : 'npm');

  let testPath;
  if (process.platform === 'win32') {
    const dirs = [
      nodeBinDir,
      gitBin ? dirname(gitBin) : null,
      npmBin ? dirname(npmBin) : null,
      join(process.env.SystemRoot || 'C:\\Windows', 'System32')
    ].filter(Boolean);
    testPath = [...new Set(dirs)].join(delimiter);
  } else {
    const targets = [
      ['node', process.execPath],
      ['npm', existsSync(join(nodeBinDir, 'npm')) ? join(nodeBinDir, 'npm') : npmBin],
      ['git', gitBin || '/usr/bin/git']
    ];
    for (const [name, target] of targets) {
      if (target && existsSync(target)) {
        try { symlinkSync(target, join(fakeBin, name)); } catch (_) {}
      }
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

function mcpInitializeFromOpenCodeConfig(entry, cwd, baseEnv) {
  return new Promise((resolvePromise, rejectPromise) => {
    const [cmd, ...args] = entry.command;
    const child = spawn(cmd, args, {
      cwd,
      env: { ...baseEnv, ...(entry.environment || {}) },
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let sentToolsList = false;
    const finish = (result, err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const done = () => (err ? rejectPromise(err) : resolvePromise(result));
      if (child.exitCode !== null || child.killed) {
        done();
        return;
      }
      const killTimer = setTimeout(done, 2000);
      child.once('exit', () => {
        clearTimeout(killTimer);
        done();
      });
      try { child.stdin.end(); } catch (_) {}
      try { child.kill(); } catch (_) {}
    };
    const timer = setTimeout(() => {
      finish(null, new Error(`MCP stdio timeout. stdout=${stdout} stderr=${stderr}`));
    }, 20000);

    child.stdin.on('error', () => {});
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.stdout.on('data', chunk => {
      stdout += chunk.toString();
      const lines = stdout.split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        try {
          const msg = JSON.parse(line);
          if (msg.id === 1 && msg.result && !sentToolsList) {
            sentToolsList = true;
            child.stdin.write(JSON.stringify({
              jsonrpc: '2.0',
              id: 2,
              method: 'tools/list',
              params: {}
            }) + '\n');
          } else if (msg.id === 2 && msg.result) {
            finish({ init: true, tools: msg.result.tools || [] }, null);
          }
        } catch (_) {}
      }
    });
    child.on('error', err => {
      finish(null, err);
    });
    child.on('exit', code => {
      if (!settled) {
        finish(null, new Error(`MCP child exited early (${code}). stderr=${stderr}`));
      }
    });

    child.stdin.write(JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'opencode-test', version: '1.0.0' }
      }
    }) + '\n');
  });
}

test('#122 init --mcp=opencode works in fresh HOME and starts MCP server cleanly', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-122-fresh-'));
  const { ws, env } = makeIsolatedEnv(base);
  try {
    const res = runCli(['init', '--mcp=opencode', '--minimal'], ws, env);
    assert.equal(res.status, 0, `init failed:\n${res.stdout}\n${res.stderr}`);

    const cfgPath = join(ws, 'opencode.json');
    assert.ok(existsSync(cfgPath), 'opencode.json must be created');
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
    assert.equal(cfg.$schema, 'https://opencode.ai/config.json');
    assert.equal(cfg.mcp?.scopekeep?.type, 'local');
    assert.ok(Array.isArray(cfg.mcp.scopekeep.command) && cfg.mcp.scopekeep.command.length >= 2);
    assert.ok(isAbsolute(cfg.mcp.scopekeep.command[0]), `command[0] must be absolute: ${cfg.mcp.scopekeep.command[0]}`);
    assert.equal(realpathSync(cfg.mcp.scopekeep.environment?.SCOPEKEEP_WORKSPACE_ROOT), realpathSync(ws));

    const docRes = runCli(['doctor', '--json'], ws, env);
    const doc = JSON.parse(docRes.stdout);
    const check = doc.checks.find(c => c.label === 'OpenCode MCP');
    assert.ok(check && check.state === 'PASS', `expected OpenCode MCP PASS, got: ${JSON.stringify(check)}`);
    assert.equal(doc.failures, 0);

    // Launch the exact generated opencode.json command and verify MCP initialize + 8 core tools
    const mcp = await mcpInitializeFromOpenCodeConfig(cfg.mcp.scopekeep, ws, env);
    assert.equal(mcp.init, true);
    assert.equal(mcp.tools.length, 8, `expected 8 core tools, got ${mcp.tools.length}`);
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#122 init --mcp=opencode handles spaces in workspace and HOME paths', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-122-spaces-'));
  const { ws, env } = makeIsolatedEnv(base, {
    homeName: 'my user home',
    wsName: 'my opencode project'
  });
  try {
    const res = runCli(['init', '--mcp=opencode', '--minimal'], ws, env);
    assert.equal(res.status, 0, `init with spaces failed:\n${res.stdout}\n${res.stderr}`);

    const cfg = JSON.parse(readFileSync(join(ws, 'opencode.json'), 'utf8'));
    assert.equal(realpathSync(cfg.mcp?.scopekeep?.environment?.SCOPEKEEP_WORKSPACE_ROOT), realpathSync(ws));

    const mcp = await mcpInitializeFromOpenCodeConfig(cfg.mcp.scopekeep, ws, env);
    assert.equal(mcp.init, true);
    assert.equal(mcp.tools.length, 8);
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#122 init --mcp=opencode merges existing opencode.json without clobbering sibling entries and creates backup', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-122-merge-'));
  const { ws, env } = makeIsolatedEnv(base);
  try {
    const cfgPath = join(ws, 'opencode.json');
    writeFileSync(cfgPath, JSON.stringify({
      $schema: 'https://opencode.ai/config.json',
      model: 'anthropic/claude-sonnet-4-5',
      theme: 'dark',
      mcp: {
        github: {
          type: 'local',
          command: ['npx', '-y', '@modelcontextprotocol/server-github']
        }
      }
    }, null, 2) + '\n', 'utf8');

    const res = runCli(['init', '--mcp=opencode', '--minimal'], ws, env);
    assert.equal(res.status, 0, `merge init failed:\n${res.stdout}\n${res.stderr}`);

    const updated = JSON.parse(readFileSync(cfgPath, 'utf8'));
    assert.equal(updated.model, 'anthropic/claude-sonnet-4-5', 'existing top-level keys must be preserved');
    assert.equal(updated.theme, 'dark');
    assert.deepEqual(updated.mcp.github, {
      type: 'local',
      command: ['npx', '-y', '@modelcontextprotocol/server-github']
    }, 'existing sibling mcp entries must be preserved');
    assert.equal(updated.mcp.scopekeep?.type, 'local');

    const backups = readdirSync(ws).filter(f => f.startsWith('opencode.json.scopekeep-backup-'));
    assert.ok(backups.length >= 1, 'must back up existing opencode.json before modifying');
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#122 init --mcp=opencode refuses corrupt opencode.json and leaves file unchanged', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-122-corrupt-'));
  const { ws, env } = makeIsolatedEnv(base);
  try {
    const cfgPath = join(ws, 'opencode.json');
    const broken = '{ bad json without closing brace';
    writeFileSync(cfgPath, broken, 'utf8');

    const res = runCli(['init', '--mcp=opencode', '--minimal'], ws, env);
    assert.notEqual(res.status, 0, 'corrupt opencode.json must fail non-zero');
    assert.equal(readFileSync(cfgPath, 'utf8'), broken, 'corrupt opencode.json must remain byte-for-byte unchanged');

    const docRes = runCli(['doctor', '--json'], ws, env);
    assert.notEqual(docRes.status, 0);
    const doc = JSON.parse(docRes.stdout);
    const check = doc.checks.find(c => c.label === 'OpenCode MCP');
    assert.ok(check && check.state === 'FAIL', `expected OpenCode MCP FAIL, got: ${JSON.stringify(check)}`);
    assert.ok(check.fix && check.fix.length > 0, 'FAIL row must include fix guidance');

    // Non-object mcp container must also be refused without modifying the file
    const badMcp = JSON.stringify({ mcp: ['not-an-object'] }, null, 2);
    writeFileSync(cfgPath, badMcp, 'utf8');
    const res2 = runCli(['init', '--mcp=opencode', '--minimal'], ws, env);
    assert.notEqual(res2.status, 0, 'non-object mcp field must fail non-zero');
    assert.equal(readFileSync(cfgPath, 'utf8'), badMcp, 'file with invalid mcp field must remain unchanged');
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

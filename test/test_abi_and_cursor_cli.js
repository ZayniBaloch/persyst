#!/usr/bin/env node

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_JS = join(REPO, 'index.js');
const TEMP_RM_OPTS = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };

function createFakeBin(dir, name, jsBody) {
  const scriptPath = join(dir, `${name}.mjs`);
  writeFileSync(scriptPath, jsBody, 'utf8');
  if (process.platform === 'win32') {
    const cmdPath = join(dir, `${name}.cmd`);
    writeFileSync(cmdPath, `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`, 'utf8');
    return cmdPath;
  }
  const shPath = join(dir, name);
  writeFileSync(shPath, `#!/bin/sh\nexec "${process.execPath}" "${scriptPath}" "$@"\n`, { mode: 0o755 });
  chmodSync(shPath, 0o755);
  return shPath;
}

test('#82 init and setup write absolute Node / sibling npx paths instead of bare node', async () => {
  const { getServerConfig, resolveAbsoluteNpxPath } = await import('../bin/init.js');
  const { buildHookConfig } = await import('../bin/setup.js');

  const prevLocal = process.env.SCOPEKEEP_USE_LOCAL_ENTRY;
  try {
    process.env.SCOPEKEEP_USE_LOCAL_ENTRY = '1';
    const localCfg = getServerConfig('proj', '/tmp/proj');
    assert.equal(localCfg.command, process.execPath);
    assert.equal(isAbsolute(localCfg.command), true);

    delete process.env.SCOPEKEEP_USE_LOCAL_ENTRY;
    const portableCfg = getServerConfig('proj', '/tmp/proj', true);
    assert.equal(isAbsolute(portableCfg.command), true);
    assert.match(portableCfg.command, /(^|[\\/])(node|npx)(\.cmd|\.exe)?$/i);
    assert.notEqual(portableCfg.command, 'npx');
    assert.notEqual(portableCfg.command, 'node');
    const globalCfg = getServerConfig('proj', '/tmp/proj', false);
    assert.equal(globalCfg.command, process.execPath);
    assert.equal(isAbsolute(globalCfg.command), true);
  } finally {
    if (prevLocal === undefined) delete process.env.SCOPEKEEP_USE_LOCAL_ENTRY;
    else process.env.SCOPEKEEP_USE_LOCAL_ENTRY = prevLocal;
  }

  const hooks = buildHookConfig('/tmp/persyst-hook.js');
  const hookCmd = hooks.SessionStart[0].hooks[0].command;
  assert.ok(hookCmd.startsWith(`"${process.execPath}"`), `hook command must pin process.execPath, got: ${hookCmd}`);
});

test('#82 MCP server fails fast at startup on native SQLite ABI mismatch instead of advertising broken tools', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-abi-failfast-'));
  const home = join(base, 'home');
  const ws = join(base, 'ws');
  mkdirSync(home, { recursive: true });
  mkdirSync(ws, { recursive: true });

  try {
    const child = spawn(process.execPath, [INDEX_JS], {
      cwd: ws,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOME: home,
        USERPROFILE: home,
        SCOPEKEEP_DIR: join(home, '.scopekeep'),
        SCOPEKEEP_WORKSPACE_ROOT: ws,
        SCOPEKEEP_DISABLE_DB_ENCRYPTION: '0',
        SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
        SCOPEKEEP_SQLITE_DRIVER: 'native',
        SCOPEKEEP_SIMULATE_ABI_MISMATCH: '1'
      },
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d.toString('utf8'); });
    child.stderr.on('data', d => { stderr += d.toString('utf8'); });
    child.stdin.write(`${JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'abi-test', version: '1.0' } }
    })}\n`);

    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch (_) {}
        reject(new Error(`MCP server did not fail fast on ABI mismatch; stdout=${stdout} stderr=${stderr}`));
      }, 15000);
      child.once('exit', c => { clearTimeout(timer); resolve(c); });
    });

    assert.notEqual(code, 0, 'MCP server must exit non-zero on startup ABI mismatch');
    assert.equal(stdout.trim(), '', `MCP server must not answer initialize/tools/list on startup ABI mismatch, got stdout: ${stdout}`);
    assert.match(stderr, /Native SQLite addon failed to load/);
    assert.match(stderr, /NODE_MODULE_VERSION 999/);
    assert.match(stderr, /npm rebuild better-sqlite3-multiple-ciphers/);
    assert.match(stderr, /scopekeep init/);
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#82 Cursor CLI (cursor-agent) auto-detection, ~/.cursor/mcp.json setup, approval note, and doctor readiness', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-cursor-cli-'));
  const home = join(base, 'home');
  const ws = join(base, 'ws');
  const fakeBin = join(base, 'bin');
  const stateFile = join(base, 'cursor-agent-state.txt');
  mkdirSync(home, { recursive: true });
  mkdirSync(ws, { recursive: true });
  mkdirSync(fakeBin, { recursive: true });
  writeFileSync(stateFile, 'needs_approval', 'utf8');
  spawnSync('git', ['init', '-q'], { cwd: ws });

  createFakeBin(fakeBin, 'cursor-agent', `
    import { existsSync, readFileSync, writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    const args = process.argv.slice(2);
    const stateFile = ${JSON.stringify(stateFile)};
    const cursorCfg = join(process.env.HOME || process.env.USERPROFILE || '', '.cursor', 'mcp.json');
    if (args[0] === '--version') {
      console.log('cursor-agent 1.0.0-test');
      process.exit(0);
    }
    if (args[0] === 'mcp' && args[1] === 'list') {
      if (!existsSync(cursorCfg)) {
        console.log('No MCP servers configured');
        process.exit(0);
      }
      const st = readFileSync(stateFile, 'utf8').trim();
      console.log(st === 'ready' ? 'scopekeep: ready' : 'scopekeep: not loaded (needs approval)');
      process.exit(0);
    }
    if (args[0] === 'mcp' && args[1] === 'enable' && args[2] === 'scopekeep') {
      writeFileSync(stateFile, 'ready', 'utf8');
      console.log('Enabled scopekeep');
      process.exit(0);
    }
    process.exit(1);
  `);

  const env = {
    ...process.env,
    NODE_ENV: 'production',
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, 'AppData', 'Roaming'),
    SCOPEKEEP_DIR: join(home, '.scopekeep'),
    SCOPEKEEP_WORKSPACE_ROOT: ws,
    SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
    PATH: `${fakeBin}${delimiter}${process.env.PATH || ''}`
  };

  try {
    // 1. Fresh zero-flag init auto-detects cursor-agent, writes ~/.cursor/mcp.json, prints approval note.
    const initRes = spawnSync(process.execPath, [INDEX_JS, 'init', '--no-ingest'], {
      cwd: ws,
      encoding: 'utf8',
      timeout: 45000,
      env
    });
    assert.equal(initRes.status, 0, `${initRes.stdout}\n${initRes.stderr}`);
    const cursorMcpPath = join(home, '.cursor', 'mcp.json');
    assert.equal(existsSync(cursorMcpPath), true, 'init must create ~/.cursor/mcp.json when cursor-agent is detected');
    assert.match(initRes.stdout, /cursor-agent mcp enable scopekeep/);

    const cursorConfig = JSON.parse(readFileSync(cursorMcpPath, 'utf8'));
    assert.ok(cursorConfig.mcpServers?.scopekeep?.command);
    assert.match(cursorConfig.mcpServers.scopekeep.command, /(^|[\\/])(npx|node)(\.cmd|\.exe)?$/i);

    // 2. Before approval, doctor --json reports Cursor MCP as WARN (needs approval) + Editor Node ABI as PASS.
    const docBefore = spawnSync(process.execPath, [INDEX_JS, 'doctor', '--json'], {
      cwd: ws,
      encoding: 'utf8',
      timeout: 45000,
      env
    });
    assert.equal(docBefore.status, 0, `${docBefore.stdout}\n${docBefore.stderr}`);
    const beforeJson = JSON.parse(docBefore.stdout);
    const cursorBefore = beforeJson.checks.find(c => c.label === 'Cursor MCP');
    assert.equal(cursorBefore?.state, 'WARN', JSON.stringify(cursorBefore));
    assert.match(cursorBefore?.detail || '', /needs approval/);
    assert.match(cursorBefore?.fix || '', /cursor-agent mcp enable scopekeep/);

    const abiBefore = beforeJson.checks.find(c => c.label === 'Editor Node ABI');
    assert.equal(abiBefore?.state, 'PASS', JSON.stringify(abiBefore));

    // 3. After running `cursor-agent mcp enable scopekeep`, doctor --json reports Cursor MCP as PASS (ready).
    const enableRes = spawnSync(process.platform === 'win32' ? 'cursor-agent.cmd' : 'cursor-agent', ['mcp', 'enable', 'scopekeep'], {
      cwd: ws,
      encoding: 'utf8',
      shell: process.platform === 'win32',
      env
    });
    assert.equal(enableRes.status, 0, enableRes.stderr);

    const docAfter = spawnSync(process.execPath, [INDEX_JS, 'doctor', '--json'], {
      cwd: ws,
      encoding: 'utf8',
      timeout: 45000,
      env
    });
    assert.equal(docAfter.status, 0, `${docAfter.stdout}\n${docAfter.stderr}`);
    const afterJson = JSON.parse(docAfter.stdout);
    const cursorAfter = afterJson.checks.find(c => c.label === 'Cursor MCP');
    assert.equal(cursorAfter?.state, 'PASS', JSON.stringify(cursorAfter));
    assert.match(cursorAfter?.detail || '', /cursor-agent: ready/);
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#82 doctor Editor Node ABI check warns when configured editor Node fails to load native SQLite addon', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-editor-abi-'));
  const home = join(base, 'home');
  const ws = join(base, 'ws');
  const fakeNodeDir = join(base, 'bad-node-dir');
  mkdirSync(join(home, '.cursor'), { recursive: true });
  mkdirSync(ws, { recursive: true });
  mkdirSync(fakeNodeDir, { recursive: true });

  // Fake "node" binary that simulates an ABI mismatch when loading better-sqlite3-multiple-ciphers.
  const badNodeName = process.platform === 'win32' ? 'node.cmd' : 'node';
  const badNodePath = join(fakeNodeDir, badNodeName);
  if (process.platform === 'win32') {
    writeFileSync(badNodePath, '@echo off\r\necho Error: The module was compiled against a different Node.js version using NODE_MODULE_VERSION 147 1>&2\r\nexit /b 1\r\n', 'utf8');
  } else {
    writeFileSync(badNodePath, '#!/bin/sh\necho "Error: The module was compiled against a different Node.js version using NODE_MODULE_VERSION 147" >&2\nexit 1\n', { mode: 0o755 });
    chmodSync(badNodePath, 0o755);
  }

  // Note: on Windows badNodePath ends in .cmd, so simulate a real node.exe check via POSIX path or skip only if .cmd doesn't match node.exe regex.
  if (process.platform === 'win32') {
    rmSync(base, TEMP_RM_OPTS);
    return;
  }

  writeFileSync(join(home, '.cursor', 'mcp.json'), JSON.stringify({
    mcpServers: {
      scopekeep: {
        type: 'stdio',
        command: badNodePath,
        args: [INDEX_JS]
      }
    }
  }, null, 2), 'utf8');

  try {
    const docRes = spawnSync(process.execPath, [INDEX_JS, 'doctor', '--json'], {
      cwd: ws,
      encoding: 'utf8',
      timeout: 45000,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        HOME: home,
        USERPROFILE: home,
        SCOPEKEEP_DIR: join(home, '.scopekeep'),
        SCOPEKEEP_WORKSPACE_ROOT: ws,
        SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
        SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
        SCOPEKEEP_SQLITE_DRIVER: 'native'
      }
    });
    const [nodeMaj, nodeMin] = process.versions.node.split('.').map(Number);
    const hasNodeSqlite = nodeMaj > 22 || (nodeMaj === 22 && nodeMin >= 5);
    if (hasNodeSqlite) {
      assert.equal(docRes.status, 0, `${docRes.stdout}\n${docRes.stderr}`);
    }
    const payload = JSON.parse(docRes.stdout);
    const abiCheck = payload.checks.find(c => c.label === 'Editor Node ABI');
    assert.equal(abiCheck?.state, 'WARN', JSON.stringify(abiCheck));
    assert.match(abiCheck?.detail || '', /Cursor/);
    assert.match(abiCheck?.detail || '', /NODE_MODULE_VERSION 147|not resolvable/);
    assert.match(abiCheck?.fix || '', /npm rebuild better-sqlite3-multiple-ciphers/);
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

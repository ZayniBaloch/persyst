import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_JS = join(REPO, 'index.js');
const HOOK_JS = join(REPO, 'hooks', 'persyst-hook.js');
const TEMP_RM_OPTS = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };

function removeTempDir(dir) {
  try { rmSync(dir, TEMP_RM_OPTS); } catch (_) { /* best-effort */ }
}

function stopChild(proc) {
  return new Promise((resolve) => {
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) {
      resolve();
      return;
    }
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    proc.once('exit', finish);
    setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} }, 1500);
    setTimeout(finish, 4000);
    try { proc.stdin.end(); } catch (_) {}
    try { proc.kill('SIGTERM'); } catch (_) { finish(); }
  });
}

function startMcp(env) {
  const proc = spawn(process.execPath, [INDEX_JS], {
    cwd: env.SCOPEKEEP_WORKSPACE_ROOT,
    env,
    stdio: ['pipe', 'pipe', 'pipe']
  });
  let buf = '';
  let id = 0;
  const pending = new Map();
  proc.stdout.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      if (!line.trim()) continue;
      try {
        const msg = JSON.parse(line);
        if (pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      } catch (_) {}
    }
  });
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const thisId = ++id;
    const timer = setTimeout(() => reject(new Error(`timeout ${method}`)), 15000);
    pending.set(thisId, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: thisId, method, params }) + '\n');
  });
  return {
    proc,
    async init() {
      await rpc('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'hook-profile-test', version: '1.0.0' }
      });
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    },
    callTool(name, args) {
      return rpc('tools/call', { name, arguments: args });
    },
    close: () => stopChild(proc)
  };
}

test('#52 hook child launch forces full profile for local and npx branches', async () => {
  const { buildHookChildLaunch } = await import(pathToFileURL(HOOK_JS).href);

  const inherited = {
    SCOPEKEEP_TOOL_PROFILE: 'core',
    PERSYST_TOOL_PROFILE: 'compact',
    SCOPEKEEP_TOOLSET: 'compact',
    PERSYST_TOOLSET: 'compact'
  };

  const local = buildHookChildLaunch('/tmp/ws', { env: inherited });
  assert.equal(local.hasLocalEntry, true);
  assert.deepEqual(local.args.slice(-2), ['--profile', 'full']);
  assert.equal(local.env.SCOPEKEEP_TOOL_PROFILE, 'full');
  assert.equal(local.env.PERSYST_TOOL_PROFILE, 'full');
  assert.equal(local.env.SCOPEKEEP_TOOLSET, 'full');
  assert.equal(local.env.PERSYST_TOOLSET, 'full');

  const npx = buildHookChildLaunch('/tmp/ws', {
    persystPath: join(tmpdir(), 'scopekeep-missing-index.js'),
    packageSpec: '@zainbaluch/scopekeep@3.0.0-alpha.3',
    env: inherited
  });
  assert.equal(npx.hasLocalEntry, false);
  assert.ok(npx.args.includes('--profile'));
  assert.ok(npx.args.includes('full'));
  assert.equal(npx.env.SCOPEKEEP_TOOL_PROFILE, 'full');
});

test('#52 hook child path exposes non-core tools when user exports core/compact', async () => {
  const { buildHookChildLaunch } = await import(pathToFileURL(HOOK_JS).href);

  for (const profile of ['core', 'compact']) {
    const base = mkdtempSync(join(tmpdir(), `scopekeep-hook-profile-${profile}-`));
    const homeDir = join(base, 'home');
    const ws = join(base, 'repo');
    mkdirSync(homeDir, { recursive: true });
    mkdirSync(ws, { recursive: true });
    writeFileSync(join(ws, 'README.md'), '# hook profile fixture\n');
    const git = (...args) => spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd: ws, encoding: 'utf8' });
    git('init', '-q');
    git('add', '.');
    git('commit', '-q', '-m', 'Decision: HookProfile9912 keep ingest available');

    const inherited = {
      ...process.env,
      NODE_ENV: 'production',
      HOME: homeDir,
      USERPROFILE: homeDir,
      SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
      SCOPEKEEP_WORKSPACE_ROOT: ws,
      SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
      SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
      SCOPEKEEP_TOOL_PROFILE: profile,
      PERSYST_TOOL_PROFILE: profile,
      SCOPEKEEP_TOOLSET: profile === 'compact' ? 'compact' : 'core',
      SCOPEKEEP_HOOK_DISABLE_HTTP: '1'
    };

    const launch = buildHookChildLaunch(ws, { env: inherited });
    const proc = spawn(launch.command, launch.args, {
      cwd: ws,
      env: launch.env,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let buf = '';
    let nextId = 0;
    const pending = new Map();
    proc.stdout.on('data', (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (pending.has(msg.id)) {
            pending.get(msg.id)(msg);
            pending.delete(msg.id);
          }
        } catch (_) {}
      }
    });
    const rpc = (method, params) => new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => reject(new Error(`timeout ${method}`)), 15000);
      pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

    try {
      await rpc('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'hook-child', version: '1.0.0' }
      });
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

      for (const [name, args] of [
        ['get_recent_memories', { limit: 3 }],
        ['get_important_memories', { limit: 3 }],
        ['ingest_git_commits', { repo_path: ws, count: 5 }]
      ]) {
        const result = await rpc('tools/call', { name, arguments: args });
        const text = result.result?.content?.[0]?.text || JSON.stringify(result);
        assert.equal(result.result?.isError, undefined, `${name} failed under inherited ${profile}: ${text}`);
        assert.doesNotMatch(text, /not found/i, `${name} missing under inherited ${profile}: ${text}`);
      }
    } finally {
      await stopChild(proc);
    }

    const hookRun = spawnSync(process.execPath, [HOOK_JS], {
      cwd: ws,
      input: JSON.stringify({
        hook_event_name: 'SessionStart',
        source: 'startup',
        cwd: ws,
        session_id: `hook-profile-${profile}`
      }),
      encoding: 'utf8',
      timeout: 30000,
      env: inherited
    });
    assert.equal(hookRun.status, 0, hookRun.stderr);
    assert.doesNotMatch(hookRun.stderr, /Tool ingest_git_commits not found/);
    removeTempDir(base);
  }
});

test('#52 interactive MCP default stays core (8 tools) even after hook changes', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-hook-profile-default-'));
  const homeDir = join(base, 'home');
  const ws = join(base, 'ws');
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(ws, { recursive: true });
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    HOME: homeDir,
    USERPROFILE: homeDir,
    SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
    SCOPEKEEP_WORKSPACE_ROOT: ws,
    SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
    SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1'
  };
  delete env.SCOPEKEEP_TOOL_PROFILE;
  delete env.PERSYST_TOOL_PROFILE;
  delete env.SCOPEKEEP_TOOLSET;
  delete env.PERSYST_TOOLSET;

  const proc = spawn(process.execPath, [INDEX_JS], { cwd: ws, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  const pending = new Map();
  let nextId = 0;
  proc.stdout.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      if (!line.trim()) continue;
      try {
        const msg = JSON.parse(line);
        if (pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      } catch (_) {}
    }
  });
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => reject(new Error(`timeout ${method}`)), 15000);
    pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });

  try {
    await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'core-default', version: '1.0.0' }
    });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const listed = await rpc('tools/list', {});
    const names = (listed.result?.tools || []).map(t => t.name).sort();
    assert.equal(names.length, 8, `expected 8 core tools, got ${names.join(',')}`);
    assert.equal(names.includes('ingest_git_commits'), false);
  } finally {
    await stopChild(proc);
    removeTempDir(base);
  }
});

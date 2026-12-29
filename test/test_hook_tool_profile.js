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
  assert.notEqual(npx.command, 'npx');
  assert.notEqual(npx.command, 'node');
  assert.doesNotMatch(String(npx.command || ''), /\.(cmd|bat)$/i);
  assert.deepEqual(npx.args.slice(-2), ['-y', '@zainbaluch/scopekeep@3.0.0-alpha.3']);
  assert.equal(npx.args.includes('--profile'), false);
  assert.equal(npx.env.SCOPEKEEP_TOOL_PROFILE, 'full');
  assert.equal(npx.env.PERSYST_TOOL_PROFILE, 'full');
  assert.equal(npx.env.SCOPEKEEP_TOOLSET, 'full');
  assert.equal(npx.env.PERSYST_TOOLSET, 'full');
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

function npmCmd() {
  return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}

function runNpm(args, opts = {}) {
  return spawnSync(npmCmd(), args, {
    encoding: 'utf8',
    timeout: 300000,
    shell: process.platform === 'win32',
    ...opts
  });
}

async function listToolsAndCall(procFactory, toolCalls) {
  const proc = procFactory();
  let buf = '';
  let nextId = 0;
  const pending = new Map();
  let stderr = '';
  proc.stderr.on('data', (chunk) => { stderr += chunk; });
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
    const timer = setTimeout(() => reject(new Error(`timeout ${method}; stderr=${stderr}`)), 20000);
    pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });

  try {
    await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'hook-npx-alpha3', version: '1.0.0' }
    });
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const listed = await rpc('tools/list', {});
    const names = (listed.result?.tools || []).map(t => t.name);
    const results = [];
    for (const [name, args] of toolCalls) {
      results.push(await rpc('tools/call', { name, arguments: args }));
    }
    return { names, results, stderr, exitCode: proc.exitCode };
  } finally {
    await stopChild(proc);
  }
}

test('#70 npx hook args start packed published 3.0.0-alpha.3 with full tools', async () => {
  const { buildHookChildLaunch } = await import(pathToFileURL(HOOK_JS).href);

  const base = mkdtempSync(join(tmpdir(), 'scopekeep-hook-npx-alpha3-'));
  const homeDir = join(base, 'home');
  const ws = join(base, 'repo');
  const packDir = join(base, 'pack');
  const installDir = join(base, 'install');
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(ws, { recursive: true });
  mkdirSync(packDir, { recursive: true });
  mkdirSync(installDir, { recursive: true });
  writeFileSync(join(ws, 'README.md'), '# hook npx alpha3 fixture\n');
  const git = (...args) => spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd: ws, encoding: 'utf8' });
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'Decision: HookNpxAlpha370 keep ingest available');

  const inherited = {
    ...process.env,
    NODE_ENV: 'production',
    HOME: homeDir,
    USERPROFILE: homeDir,
    SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
    SCOPEKEEP_WORKSPACE_ROOT: ws,
    SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
    SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
    SCOPEKEEP_TOOL_PROFILE: 'core',
    PERSYST_TOOL_PROFILE: 'core',
    SCOPEKEEP_TOOLSET: 'core',
    PERSYST_TOOLSET: 'core',
    SCOPEKEEP_HOOK_DISABLE_HTTP: '1',
    npm_config_cache: join(base, 'npm-cache')
  };

  const launch = buildHookChildLaunch(ws, {
    persystPath: join(base, 'missing-index.js'),
    packageSpec: '@zainbaluch/scopekeep@3.0.0-alpha.3',
    env: inherited
  });
  assert.equal(launch.hasLocalEntry, false);
  assert.deepEqual(launch.args.slice(-2), ['-y', '@zainbaluch/scopekeep@3.0.0-alpha.3']);
  assert.equal(launch.args.some((arg) => String(arg).includes('profile')), false);
  assert.equal(launch.env.SCOPEKEEP_TOOL_PROFILE, 'full');

  const packed = runNpm(['pack', '@zainbaluch/scopekeep@3.0.0-alpha.3', '--pack-destination', packDir], {
    cwd: packDir,
    env: inherited
  });
  assert.equal(packed.status, 0, `npm pack published alpha.3 failed: ${packed.stderr || packed.stdout}`);
  const tarballName = (packed.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop();
  assert.ok(tarballName, `npm pack did not print a tarball name: ${packed.stdout}`);
  const tarball = join(packDir, tarballName);

  writeFileSync(join(installDir, 'package.json'), JSON.stringify({ name: 'alpha3-hook-fixture', private: true }));
  const installed = runNpm(['install', tarball, '--omit=dev', '--no-fund', '--no-audit'], {
    cwd: installDir,
    env: inherited
  });
  assert.equal(installed.status, 0, `npm install packed alpha.3 failed: ${installed.stderr || installed.stdout}`);

  const publishedIndex = join(installDir, 'node_modules', '@zainbaluch', 'scopekeep', 'index.js');

  const rejected = spawnSync(process.execPath, [publishedIndex, '--profile', 'full'], {
    cwd: ws,
    env: launch.env,
    encoding: 'utf8',
    timeout: 15000
  });
  assert.equal(rejected.status, 2, `published alpha.3 should reject --profile, got status ${rejected.status}: ${rejected.stderr}`);
  assert.match(rejected.stderr, /Unknown command: --profile/);

  // npx resolves the package and then forwards any args after the spec.
  // The hook must not append flags that alpha.3 treats as unknown commands.
  const specIdx = launch.args.indexOf('@zainbaluch/scopekeep@3.0.0-alpha.3');
  const extraArgs = specIdx >= 0 ? launch.args.slice(specIdx + 1) : [];
  const { names, results } = await listToolsAndCall(
    () => spawn(process.execPath, [publishedIndex, ...extraArgs], {
      cwd: ws,
      env: launch.env,
      stdio: ['pipe', 'pipe', 'pipe']
    }),
    [
      ['get_recent_memories', { limit: 3 }],
      ['get_important_memories', { limit: 3 }],
      ['ingest_git_commits', { repo_path: ws, count: 5 }]
    ]
  );

  assert.equal(names.length, 23, `expected 23 tools from packed alpha.3, got ${names.length}: ${names.join(',')}`);
  assert.equal(names.includes('ingest_git_commits'), true);
  for (const [i, name] of ['get_recent_memories', 'get_important_memories', 'ingest_git_commits'].entries()) {
    const result = results[i];
    const text = result.result?.content?.[0]?.text || JSON.stringify(result);
    assert.equal(result.result?.isError, undefined, `${name} failed on packed alpha.3: ${text}`);
    assert.doesNotMatch(text, /not found/i, `${name} missing on packed alpha.3: ${text}`);
  }

  removeTempDir(base);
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

test('#117 buildHookChildLaunch never emits bare npx/node or .cmd/.bat on win32/posix, handles compact gracefully, and doctor flags broken hook index', async () => {
  const { buildHookChildLaunch } = await import(pathToFileURL(HOOK_JS).href);
  const { inspectClaudeHooks } = await import(pathToFileURL(join(REPO, 'bin', 'diagnostics.js')).href);
  const { readFileSync } = await import('node:fs');

  // 1. win32 missing index with only npx.cmd -> wraps via cmd /c <abs npx.cmd>, never command: *.cmd
  const winLaunch = buildHookChildLaunch('C:\\repo', {
    persystPath: 'C:\\missing\\index.js',
    packageSpec: '@zainbaluch/scopekeep@3.0.0-alpha.3',
    nodeExecPath: 'C:\\volta\\bin\\node.exe',
    platform: 'win32',
    exists: p => p === 'C:\\volta\\bin\\npx.cmd',
    resolveNpxCli: () => null,
    comSpec: 'C:\\Windows\\System32\\cmd.exe',
    env: {}
  });
  assert.equal(winLaunch.hasLocalEntry, false);
  assert.equal(winLaunch.command, 'C:\\Windows\\System32\\cmd.exe');
  assert.doesNotMatch(winLaunch.command, /\.(cmd|bat)$/i);
  assert.deepEqual(winLaunch.args, ['/c', 'C:\\volta\\bin\\npx.cmd', '-y', '@zainbaluch/scopekeep@3.0.0-alpha.3']);

  // 2. posix transient _npx index with npx-cli.js -> uses absolute node + npx-cli.js
  const posixCli = '/opt/node/lib/node_modules/npm/bin/npx-cli.js';
  const posixLaunch = buildHookChildLaunch('/tmp/repo', {
    persystPath: '/tmp/.npm/_npx/deadbeef/node_modules/@zainbaluch/scopekeep/index.js',
    packageSpec: '@zainbaluch/scopekeep@3.0.0-alpha.3',
    nodeExecPath: '/opt/node/bin/node',
    platform: 'linux',
    exists: p => p === posixCli || p.includes('_npx'),
    resolveNpxCli: () => posixCli,
    env: {}
  });
  assert.equal(posixLaunch.hasLocalEntry, false);
  assert.equal(posixLaunch.command, '/opt/node/bin/node');
  assert.deepEqual(posixLaunch.args, [posixCli, '-y', '@zainbaluch/scopekeep@3.0.0-alpha.3']);

  // 3. Unresolved launcher (nothing exists on posix or win32) -> returns command: null, never bare npx/.cmd
  for (const plat of ['linux', 'win32']) {
    const noneLaunch = buildHookChildLaunch('/tmp/repo', {
      persystPath: '/nonexistent/index.js',
      packageSpec: '@zainbaluch/scopekeep@3.0.0-alpha.3',
      nodeExecPath: plat === 'win32' ? 'C:\\isolated\\node.exe' : '/isolated/node',
      platform: plat,
      exists: () => false,
      resolveNpxCli: () => null,
      resolveAbsNpx: () => null,
      env: {}
    });
    assert.equal(noneLaunch.command, null);
    assert.ok(noneLaunch.unresolvedReason);
  }

  // 4. End-to-end simulated SessionStart compact hook with missing baked index & no npx launcher exits 0 cleanly
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-hook-117-'));
  const home = join(base, 'home');
  const ws = join(base, 'ws');
  const hooksDir = join(home, '.scopekeep', 'hooks');
  const claudeDir = join(home, '.claude');
  mkdirSync(hooksDir, { recursive: true });
  mkdirSync(claudeDir, { recursive: true });
  mkdirSync(ws, { recursive: true });

  try {
    const missingHookPath = join(hooksDir, 'persyst-hook.js');
    const hookSrc = readFileSync(HOOK_JS, 'utf8')
      .replaceAll('{{PERSYST_INDEX_PATH}}', join(base, 'deleted-index.js').replace(/\\/g, '/'))
      .replaceAll('{{PERSYST_WORKER_PATH}}', join(base, 'deleted-worker.js').replace(/\\/g, '/'))
      .replaceAll('{{PERSYST_PACKAGE_SPEC}}', '@zainbaluch/scopekeep@3.0.0-alpha.3')
      .replaceAll('{{PERSYST_NPX_CLI_PATH}}', '');
    writeFileSync(missingHookPath, hookSrc, 'utf8');
    writeFileSync(join(hooksDir, 'package.json'), '{"type":"module"}\n', 'utf8');

    const compactRes = spawnSync(process.execPath, [missingHookPath], {
      cwd: ws,
      input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'compact', cwd: ws }),
      encoding: 'utf8',
      timeout: 15000,
      env: {
        HOME: home,
        USERPROFILE: home,
        PATH: '',
        SCOPEKEEP_DIR: join(home, '.scopekeep'),
        SCOPEKEEP_HOOK_DISABLE_HTTP: '1',
        SCOPEKEEP_DEBUG: '1'
      }
    });
    assert.equal(compactRes.status, 0, `hook must exit 0 gracefully even when launcher is unresolved: ${compactRes.stderr}`);

    // 5. doctor's inspectClaudeHooks reports missing and transient _npx baked index paths
    writeFileSync(
      join(claudeDir, 'settings.json'),
      JSON.stringify({
        hooks: {
          SessionStart: [{ matcher: '', hooks: [{ type: 'command', command: `"${process.execPath}" "${missingHookPath}"` }] }]
        }
      }),
      'utf8'
    );
    const missingCheck = inspectClaudeHooks(home);
    assert.match(missingCheck.hook_launcher_issue || '', /missing entrypoint/i, JSON.stringify(missingCheck));

    const transientHookSrc = readFileSync(HOOK_JS, 'utf8')
      .replaceAll('{{PERSYST_INDEX_PATH}}', '/tmp/.npm/_npx/deadbeef/node_modules/@zainbaluch/scopekeep/index.js')
      .replaceAll('{{PERSYST_WORKER_PATH}}', '/tmp/w.js')
      .replaceAll('{{PERSYST_PACKAGE_SPEC}}', '@zainbaluch/scopekeep@3.0.0-alpha.3')
      .replaceAll('{{PERSYST_NPX_CLI_PATH}}', '');
    writeFileSync(missingHookPath, transientHookSrc, 'utf8');
    const transientCheck = inspectClaudeHooks(home);
    assert.match(transientCheck.hook_launcher_issue || '', /transient npx cache path/i, JSON.stringify(transientCheck));
  } finally {
    removeTempDir(base);
  }
});

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_JS = join(REPO, 'index.js');

const EXPECTED_CORE_TOOLS = [
  'add_memory',
  'save_conversation_insights',
  'search_memories',
  'get_memory',
  'update_memory',
  'delete_memory',
  'get_memory_history',
  'get_optimized_context'
];

const TEMP_RM_OPTS = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };

function stopChild(proc) {
  return new Promise((resolve) => {
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) {
      resolve();
      return;
    }
    let settled = false;
    let forceTimer;
    let giveUp;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(forceTimer);
      clearTimeout(giveUp);
      resolve();
    };
    proc.once('exit', finish);
    proc.once('close', finish);
    forceTimer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch (_) {}
    }, 1500);
    giveUp = setTimeout(finish, 4000);
    try { proc.stdin.end(); } catch (_) {}
    try { proc.kill('SIGTERM'); } catch (_) { finish(); }
  });
}

function listToolsViaStdio({ args = [], extraEnv = {}, workspaceDir, homeDir }) {
  return new Promise((resolve, reject) => {
    const cleanEnv = { ...process.env };
    delete cleanEnv.SCOPEKEEP_TOOL_PROFILE;
    delete cleanEnv.PERSYST_TOOL_PROFILE;
    delete cleanEnv.SCOPEKEEP_TOOLSET;
    delete cleanEnv.PERSYST_TOOLSET;

    const proc = spawn(process.execPath, [INDEX_JS, ...args], {
      cwd: workspaceDir,
      env: {
        ...cleanEnv,
        NODE_ENV: 'production',
        HOME: homeDir,
        USERPROFILE: homeDir,
        SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
        SCOPEKEEP_WORKSPACE_ROOT: workspaceDir,
        SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
        SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
        ...extraEnv
      },
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let buf = '';
    let stderr = '';
    let id = 0;
    const pending = new Map();

    const timer = setTimeout(async () => {
      await stopChild(proc);
      reject(new Error(`Timeout waiting for MCP stdio response. stderr:\n${stderr}`));
    }, 20000);

    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (pending.has(msg.id)) {
            const cb = pending.get(msg.id);
            pending.delete(msg.id);
            cb(msg);
          }
        } catch (_) {}
      }
    });
    proc.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });

    const send = (method, params) => new Promise((res) => {
      const reqId = ++id;
      pending.set(reqId, res);
      proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: reqId, method, params })}\n`);
    });

    (async () => {
      try {
        const initRes = await send('initialize', {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'test-tool-profiles', version: '1.0' }
        });
        proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
        const listRes = await send('tools/list', {});
        clearTimeout(timer);
        await stopChild(proc);
        resolve({
          instructions: initRes?.result?.instructions || '',
          tools: listRes?.result?.tools || []
        });
      } catch (err) {
        clearTimeout(timer);
        await stopChild(proc);
        reject(err);
      }
    })();
  });
}

test('#39 resolveToolsetMode precedence, defaults, aliases, and validation', async () => {
  const { resolveToolsetMode, CORE_PROFILE_TOOLS, COMPACT_CORE_TOOLS } = await import('../src/tools.js');

  assert.equal(CORE_PROFILE_TOOLS.size, 8);
  assert.deepEqual([...CORE_PROFILE_TOOLS].sort(), [...EXPECTED_CORE_TOOLS].sort());
  assert.equal(COMPACT_CORE_TOOLS.size, 5);

  // Default is core
  assert.equal(resolveToolsetMode(null, { argv: ['node', 'index.js'], env: {} }), 'core');

  // 1. --profile overrides SCOPEKEEP_TOOL_PROFILE, options.mode, SCOPEKEEP_TOOLSET, and --compact
  assert.equal(
    resolveToolsetMode('compact', {
      argv: ['node', 'index.js', '--profile', 'full', '--compact'],
      env: { SCOPEKEEP_TOOL_PROFILE: 'core', SCOPEKEEP_TOOLSET: 'compact' }
    }),
    'full'
  );
  assert.equal(
    resolveToolsetMode('full', {
      argv: ['node', 'index.js', '--profile=core'],
      env: { SCOPEKEEP_TOOL_PROFILE: 'full' }
    }),
    'core'
  );

  // 2. SCOPEKEEP_TOOL_PROFILE overrides options.mode, legacy PERSYST_TOOL_PROFILE, SCOPEKEEP_TOOLSET, --compact
  assert.equal(
    resolveToolsetMode('full', {
      argv: ['node', 'index.js', '--compact'],
      env: {
        SCOPEKEEP_TOOL_PROFILE: 'core',
        PERSYST_TOOL_PROFILE: 'full',
        SCOPEKEEP_TOOLSET: 'full'
      }
    }),
    'core'
  );

  // 3. Explicit programmatic options.mode overrides legacy SCOPEKEEP_TOOLSET / --compact
  assert.equal(
    resolveToolsetMode('full', {
      argv: ['node', 'index.js', '--compact'],
      env: { SCOPEKEEP_TOOLSET: 'compact' }
    }),
    'full'
  );

  // 4. Legacy SCOPEKEEP_TOOLSET -> PERSYST_TOOLSET -> --compact
  assert.equal(
    resolveToolsetMode(null, {
      argv: ['node', 'index.js'],
      env: { SCOPEKEEP_TOOLSET: 'compact', PERSYST_TOOLSET: 'full' }
    }),
    'compact'
  );
  assert.equal(
    resolveToolsetMode(null, {
      argv: ['node', 'index.js'],
      env: { PERSYST_TOOLSET: 'full' }
    }),
    'full'
  );
  assert.equal(
    resolveToolsetMode(null, {
      argv: ['node', 'index.js', '--compact'],
      env: {}
    }),
    'compact'
  );

  // Invalid values throw INVALID_TOOL_PROFILE
  assert.throws(
    () => resolveToolsetMode(null, { argv: ['node', 'index.js', '--profile', 'lite'], env: {} }),
    (err) => err?.code === 'INVALID_TOOL_PROFILE' && /lite/.test(err.message) && /core, full, compact/.test(err.message)
  );
  assert.throws(
    () => resolveToolsetMode(null, { argv: ['node', 'index.js'], env: { SCOPEKEEP_TOOL_PROFILE: 'foo' } }),
    (err) => err?.code === 'INVALID_TOOL_PROFILE' && /foo/.test(err.message) && /core, full, compact/.test(err.message)
  );
});

test('#39 invalid profile CLI flag or env var exits with code 2, stderr error only, empty stdout', () => {
  const cases = [
    { args: ['--profile', 'lite'], env: {} },
    { args: ['--profile=invalid'], env: {} },
    { args: ['--profile'], env: {} },
    { args: [], env: { SCOPEKEEP_TOOL_PROFILE: 'foo' } }
  ];

  for (const tc of cases) {
    const cleanEnv = { ...process.env };
    delete cleanEnv.SCOPEKEEP_TOOL_PROFILE;
    delete cleanEnv.PERSYST_TOOL_PROFILE;
    delete cleanEnv.SCOPEKEEP_TOOLSET;
    delete cleanEnv.PERSYST_TOOLSET;

    const res = spawnSync(process.execPath, [INDEX_JS, ...tc.args], {
      cwd: REPO,
      encoding: 'utf8',
      timeout: 10000,
      env: { ...cleanEnv, ...tc.env }
    });
    assert.equal(res.status, 2, `Expected exit 2 for ${JSON.stringify(tc)}, got ${res.status} (stderr: ${res.stderr})`);
    assert.equal(res.stdout, '', `Must never write profile error to stdout for ${JSON.stringify(tc)}`);
    assert.match(res.stderr, /core, full, compact/, `stderr should list allowed profiles: ${res.stderr}`);
  }

  // --help documents --profile
  const helpRes = spawnSync(process.execPath, [INDEX_JS, '--help'], { encoding: 'utf8', timeout: 10000 });
  assert.equal(helpRes.status, 0);
  assert.match(helpRes.stdout, /--profile/);
});

test('#39 MCP stdio tools/list: default core (8 tools), full (23 tools), compact (6 tools), instructions, and >=60% schema reduction', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-profile-e2e-'));
  const homeDir = join(base, 'home');
  const ws = join(base, 'ws');
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(ws, { recursive: true });

  try {
    // 1. Default startup -> core (exact 8 tools, no scopekeep_advanced)
    const coreRes = await listToolsViaStdio({ workspaceDir: ws, homeDir });
    const coreNames = coreRes.tools.map(t => t.name);
    assert.equal(coreNames.length, 8, `Expected 8 core tools, got ${coreNames.length}: ${coreNames.join(', ')}`);
    assert.deepEqual([...coreNames].sort(), [...EXPECTED_CORE_TOOLS].sort());
    assert.equal(coreNames.includes('scopekeep_advanced'), false, 'core profile must not register scopekeep_advanced');

    // Instructions in core mode must describe core tools and must not mention scopekeep_advanced or unexposed tools
    assert.ok(coreRes.instructions.includes('search_memories'));
    assert.ok(coreRes.instructions.includes('get_optimized_context'));
    assert.ok(coreRes.instructions.includes('get_memory_history'));
    assert.ok(!coreRes.instructions.includes('scopekeep_advanced'), 'core instructions must not mention scopekeep_advanced');
    assert.ok(!coreRes.instructions.includes('export_audit_log'), 'core instructions must not mention non-core tools');

    // 2. --profile full -> all 23 tools
    const fullCliRes = await listToolsViaStdio({ args: ['--profile', 'full'], workspaceDir: ws, homeDir });
    assert.equal(fullCliRes.tools.length, 23, `Expected 23 tools for --profile full, got ${fullCliRes.tools.length}`);

    // 3. SCOPEKEEP_TOOL_PROFILE=full -> all 23 tools
    const fullEnvRes = await listToolsViaStdio({ extraEnv: { SCOPEKEEP_TOOL_PROFILE: 'full' }, workspaceDir: ws, homeDir });
    assert.equal(fullEnvRes.tools.length, 23);

    // 4. --profile full overrides SCOPEKEEP_TOOL_PROFILE=core
    const overrideRes = await listToolsViaStdio({
      args: ['--profile', 'full'],
      extraEnv: { SCOPEKEEP_TOOL_PROFILE: 'core' },
      workspaceDir: ws,
      homeDir
    });
    assert.equal(overrideRes.tools.length, 23);

    // 5. Legacy --compact and SCOPEKEEP_TOOLSET=compact -> 5 core + scopekeep_advanced (6 tools)
    const compactFlagRes = await listToolsViaStdio({ args: ['--compact'], workspaceDir: ws, homeDir });
    assert.equal(compactFlagRes.tools.length, 6);
    assert.ok(compactFlagRes.tools.some(t => t.name === 'scopekeep_advanced'));

    const compactEnvRes = await listToolsViaStdio({ extraEnv: { SCOPEKEEP_TOOLSET: 'compact' }, workspaceDir: ws, homeDir });
    assert.equal(compactEnvRes.tools.length, 6);
    assert.ok(compactEnvRes.tools.some(t => t.name === 'scopekeep_advanced'));

    // 6. Schema-size assertion: core serialized tools/list must be >= 60% smaller than full
    const coreSerialized = JSON.stringify(coreRes.tools);
    const fullSerialized = JSON.stringify(fullCliRes.tools);
    const reductionPct = ((fullSerialized.length - coreSerialized.length) / fullSerialized.length) * 100;
    const coreApproxTokens = Math.round(coreSerialized.length / 4);
    const fullApproxTokens = Math.round(fullSerialized.length / 4);
    console.log(
      `[profile-benchmark] core=${coreSerialized.length} chars (~${coreApproxTokens} tokens, 8 tools) vs ` +
      `full=${fullSerialized.length} chars (~${fullApproxTokens} tokens, 23 tools) => ${reductionPct.toFixed(1)}% smaller`
    );
    assert.ok(
      reductionPct >= 60,
      `Expected core schema to be at least 60% smaller than full; got ${reductionPct.toFixed(1)}% (core=${coreSerialized.length}, full=${fullSerialized.length})`
    );
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#39 bin/init.js generated VS Code config remains valid and launches core profile cleanly', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-init-profile-'));
  const homeDir = join(base, 'home');
  const ws = join(base, 'ws');
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(ws, { recursive: true });

  try {
    const initRun = spawnSync(process.execPath, [INDEX_JS, 'init', '--mcp=vscode', '--minimal'], {
      cwd: ws,
      encoding: 'utf8',
      timeout: 15000,
      env: {
        ...process.env,
        HOME: homeDir,
        USERPROFILE: homeDir,
        SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
        SCOPEKEEP_WORKSPACE_ROOT: ws,
        SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
      }
    });
    assert.equal(initRun.status, 0, initRun.stderr);

    const cfg = JSON.parse(readFileSync(join(ws, '.vscode', 'mcp.json'), 'utf8'));
    assert.ok(cfg.servers?.scopekeep, 'VS Code config must define scopekeep server');
    assert.equal(cfg.servers.scopekeep.env.SCOPEKEEP_WORKSPACE_ROOT, '${workspaceFolder}');

    // Simulate launching with the generated server env (substituting ${workspaceFolder} -> ws)
    const launchEnv = { ...cfg.servers.scopekeep.env, SCOPEKEEP_WORKSPACE_ROOT: ws };
    const listed = await listToolsViaStdio({ extraEnv: launchEnv, workspaceDir: ws, homeDir });
    assert.equal(listed.tools.length, 8, 'Generated config launches default 8-tool core profile cleanly');
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_JS = join(REPO, 'index.js');
const HOOK_JS = join(REPO, 'hooks', 'persyst-hook.js');
const TEMP_RM_OPTS = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };

function removeTempDir(dir) {
  rmSync(dir, TEMP_RM_OPTS);
}

// proc.kill() returns before the child exits. On Windows the SQLite file
// stays locked until that exit, so rmSync must wait (and retry).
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
    if (proc.exitCode !== null || proc.signalCode !== null) {
      finish();
      return;
    }
    forceTimer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch (_) {}
    }, 1500);
    giveUp = setTimeout(finish, 4000);
    try { proc.stdin.end(); } catch (_) {}
    try { proc.kill('SIGTERM'); } catch (_) { finish(); }
  });
}

function startMcpSession(workspaceDir, homeDir, extraEnv = {}) {
  const proc = spawn(process.execPath, [INDEX_JS], {
    cwd: workspaceDir,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOME: homeDir,
      USERPROFILE: homeDir,
      SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
      SCOPEKEEP_WORKSPACE_ROOT: workspaceDir,
      SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
      SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
      ...(!extraEnv.SCOPEKEEP_TOOLSET && !extraEnv.SCOPEKEEP_TOOL_PROFILE ? { SCOPEKEEP_TOOL_PROFILE: 'full' } : {}),
      ...extraEnv
    },
    stdio: ['pipe', 'pipe', 'pipe']
  });

  let buf = '';
  let id = 0;
  const pending = new Map();
  let stderr = '';

  proc.stdout.on('data', chunk => {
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
  proc.on('error', () => {});
  proc.stdin.on('error', () => {});
  proc.stdout.on('error', () => {});
  proc.stderr.on('error', () => {});
  proc.stderr.on('data', chunk => { stderr += chunk; });

  const send = (method, params) => new Promise((resolve, reject) => {
    const reqId = ++id;
    const timer = setTimeout(() => {
      pending.delete(reqId);
      reject(new Error(`Timeout waiting for ${method}. stderr:\n${stderr}`));
    }, 30000);
    pending.set(reqId, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: reqId, method, params })}\n`);
  });

  async function init() {
    await send('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test-sealed-mode', version: '1.0' }
    });
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  }

  async function callTool(name, args = {}) {
    const res = await send('tools/call', { name, arguments: args });
    const raw = res.result?.content?.map(c => c.text).join('\n') || '{}';
    return JSON.parse(raw);
  }

  function close() {
    return stopChild(proc);
  }

  return { init, callTool, close };
}

test('#28 mode resolution precedence: env > .scopekeep.json > workspace settings.json > default shared', async () => {
  const { resolveWorkspaceMode, writeWorkspaceSealedSetting, writeRepoSealedConfig } = await import('../src/scopes.js');
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-precedence-'));
  const ws = join(base, 'repo');
  const dbDir = join(base, 'dbdir');
  mkdirSync(ws, { recursive: true });
  mkdirSync(dbDir, { recursive: true });

  try {
    // 4. Default: shared
    let res = resolveWorkspaceMode({ workspaceRoot: ws, dbDir, env: {} });
    assert.equal(res.mode, 'shared');
    assert.equal(res.sealed, false);
    assert.equal(res.source, 'default');

    // 3. Workspace setting sealed: true
    writeWorkspaceSealedSetting(true, { workspaceRoot: ws, dbDir });
    res = resolveWorkspaceMode({ workspaceRoot: ws, dbDir, env: {} });
    assert.equal(res.mode, 'sealed');
    assert.equal(res.sealed, true);
    assert.equal(res.source, 'workspace-setting');

    // 2. Repo config overrides workspace setting
    writeRepoSealedConfig(false, { workspaceRoot: ws });
    res = resolveWorkspaceMode({ workspaceRoot: ws, dbDir, env: {} });
    assert.equal(res.mode, 'shared');
    assert.equal(res.source, 'repo-config');

    writeRepoSealedConfig(true, { workspaceRoot: ws });
    res = resolveWorkspaceMode({ workspaceRoot: ws, dbDir, env: {} });
    assert.equal(res.mode, 'sealed');
    assert.equal(res.source, 'repo-config');

    // 1. Env overrides everything (both SCOPEKEEP_SEALED and legacy PERSYST_SEALED)
    res = resolveWorkspaceMode({ workspaceRoot: ws, dbDir, env: { SCOPEKEEP_SEALED: '0' } });
    assert.equal(res.mode, 'shared');
    assert.equal(res.source, 'env');

    res = resolveWorkspaceMode({ workspaceRoot: ws, dbDir, env: { PERSYST_SEALED: '0' } });
    assert.equal(res.mode, 'shared');
    assert.equal(res.source, 'env');

    res = resolveWorkspaceMode({ workspaceRoot: ws, dbDir, env: { SCOPEKEEP_SEALED: '1', PERSYST_SEALED: '0' } });
    assert.equal(res.mode, 'sealed');
    assert.equal(res.env_var, 'SCOPEKEEP_SEALED');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('#28 sealed mode via env, .scopekeep.json, and init --sealed: never opens/creates global DB and blocks all global reads/writes', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-sealed-e2e-'));
  const homeDir = join(base, 'home');
  const sealedEnvRepo = join(base, 'sealed-env-repo');
  const sharedRepo = join(base, 'shared-repo');
  const sealedConfigRepo = join(base, 'sealed-config-repo');
  const sealedInitRepo = join(base, 'sealed-init-repo');
  for (const d of [homeDir, sealedEnvRepo, sharedRepo, sealedConfigRepo, sealedInitRepo]) {
    mkdirSync(d, { recursive: true });
  }

  const globalDbPath = join(homeDir, '.scopekeep', 'global', 'scopekeep-global.db');
  const globalKeyPath = join(homeDir, '.scopekeep', 'global', 'scopekeep.key');

  const sessEnvSealed = startMcpSession(sealedEnvRepo, homeDir, { SCOPEKEEP_SEALED: '1' });
  let sessShared = null;
  let sessRepoConfigSealed = null;
  let sessInitSealed = null;

  try {
    // 1. Sealed process via SCOPEKEEP_SEALED=1 must NEVER create or open global DB/key files
    await sessEnvSealed.init();
    const projAdd = await sessEnvSealed.callTool('add_memory', {
      content: 'Decision: Sealed client repository uses strict HIPAA audit logging',
      agent_id: 'claude-code'
    });
    assert.equal(projAdd.success, true);
    assert.equal(projAdd.mode, 'sealed');
    assert.equal(projAdd.scope, 'project');

    const badGlobalWrite = await sessEnvSealed.callTool('add_memory', {
      content: 'Preference: Should never reach global layer',
      scope: 'global'
    });
    assert.match(badGlobalWrite.error, /sealed mode/i);

    const badGlobalRead = await sessEnvSealed.callTool('search_memories', {
      query: 'HIPAA',
      scope: 'global'
    });
    assert.match(badGlobalRead.error, /sealed mode/i);

    const sealedSearch = await sessEnvSealed.callTool('search_memories', {
      query: 'HIPAA audit logging',
      verbose: true
    });
    assert.equal(sealedSearch.mode, 'sealed');
    assert.equal(sealedSearch.attestation?.workspace_mode, 'sealed');

    const verifyAtt = await sessEnvSealed.callTool('verify_attestation', {
      attestation_id: sealedSearch.attestation.attestation_id
    });
    assert.equal(verifyAtt.valid, true, `sealed attestation must verify cleanly: ${JSON.stringify(verifyAtt)}`);

    // save_conversation_insights in sealed mode routes Preference: to project (never global)
    const sealedInsight = await sessEnvSealed.callTool('save_conversation_insights', {
      insights: ['Preference: Keep all client logs scrubbed']
    });
    assert.equal(sealedInsight.success, true);
    assert.equal(sealedInsight.stored[0].scope, 'project');

    // Global DB and key file MUST NOT exist on disk after all sealed operations!
    assert.equal(existsSync(globalDbPath), false, 'sealed process must never create global DB file');
    assert.equal(existsSync(globalKeyPath), false, 'sealed process must never create global key file');
    await sessEnvSealed.close();

    // 2. Now seed a global preference from a shared repo
    sessShared = startMcpSession(sharedRepo, homeDir);
    await sessShared.init();
    const globalSeed = await sessShared.callTool('add_memory', {
      content: 'Preference: GlobalUserMarker8821 prefer neovim keybindings everywhere',
      scope: 'global'
    });
    assert.equal(globalSeed.success, true);
    assert.equal(existsSync(globalDbPath), true);
    await sessShared.close();

    // 3. Sealed via committed .scopekeep.json cannot read the existing global preference or global ref
    writeFileSync(join(sealedConfigRepo, '.scopekeep.json'), JSON.stringify({ sealed: true }, null, 2) + '\n');
    sessRepoConfigSealed = startMcpSession(sealedConfigRepo, homeDir);
    await sessRepoConfigSealed.init();

    const sealedAutoSearch = await sessRepoConfigSealed.callTool('search_memories', {
      query: 'GlobalUserMarker8821 neovim keybindings'
    });
    assert.equal(sealedAutoSearch.mode, 'sealed');
    assert.equal(
      sealedAutoSearch.results.some(r => r.content.includes('GlobalUserMarker8821')),
      false,
      'sealed repo via .scopekeep.json must not see global preference'
    );

    const sealedGetGlobalRef = await sessRepoConfigSealed.callTool('get_memory', { ref: globalSeed.ref });
    assert.match(sealedGetGlobalRef.error, /sealed mode/i);
    await sessRepoConfigSealed.close();

    // 4. init --sealed --dry-run writes nothing; init --sealed --commit-config writes both files
    const cliEnv = {
      ...process.env,
      NODE_ENV: 'production',
      HOME: homeDir,
      USERPROFILE: homeDir,
      SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
      SCOPEKEEP_WORKSPACE_ROOT: sealedInitRepo,
      SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
    };

    const dryRun = spawnSync(process.execPath, [INDEX_JS, 'init', '--sealed', '--commit-config', '--minimal', '--dry-run'], {
      cwd: sealedInitRepo,
      encoding: 'utf8',
      timeout: 45000,
      env: cliEnv
    });
    assert.equal(dryRun.status, 0, dryRun.stderr);
    assert.match(dryRun.stdout, /--dry-run: no files were written/);
    assert.equal(existsSync(join(sealedInitRepo, '.scopekeep.json')), false);

    const initSealed = spawnSync(process.execPath, [INDEX_JS, 'init', '--sealed', '--commit-config', '--minimal', '--mcp=vscode'], {
      cwd: sealedInitRepo,
      encoding: 'utf8',
      timeout: 45000,
      env: cliEnv
    });
    assert.equal(initSealed.status, 0, `${initSealed.stdout}\n${initSealed.stderr}`);
    const committedCfg = JSON.parse(readFileSync(join(sealedInitRepo, '.scopekeep.json'), 'utf8'));
    assert.equal(committedCfg.sealed, true);

    // status and doctor report sealed mode & source
    const statusSealed = spawnSync(process.execPath, [INDEX_JS, 'status'], {
      cwd: sealedInitRepo,
      encoding: 'utf8',
      timeout: 45000,
      env: cliEnv
    });
    assert.equal(statusSealed.status, 0, statusSealed.stderr);
    assert.match(statusSealed.stdout, /Mode:\s+sealed/);
    assert.match(statusSealed.stdout, /Global DB:\s+disabled \(sealed mode\)/);

    const doctorSealed = spawnSync(process.execPath, [INDEX_JS, 'doctor'], {
      cwd: sealedInitRepo,
      encoding: 'utf8',
      timeout: 45000,
      env: cliEnv
    });
    assert.equal(doctorSealed.status, 0, `${doctorSealed.stdout}\n${doctorSealed.stderr}`);
    assert.match(doctorSealed.stdout, /Memory mode.*sealed/);

    // init --shared removes workspace setting and warns without editing committed .scopekeep.json
    const initShared = spawnSync(process.execPath, [INDEX_JS, 'init', '--shared', '--minimal', '--mcp=vscode'], {
      cwd: sealedInitRepo,
      encoding: 'utf8',
      timeout: 45000,
      env: cliEnv
    });
    assert.equal(initShared.status, 0, `${initShared.stdout}\n${initShared.stderr}`);
    assert.match(initShared.stdout, /was NOT edited/);
    assert.equal(JSON.parse(readFileSync(join(sealedInitRepo, '.scopekeep.json'), 'utf8')).sealed, true);

    // Claude Code hook in sealed mode does NOT inject global preferences
    sessInitSealed = startMcpSession(sealedInitRepo, homeDir);
    await sessInitSealed.init();
    await sessInitSealed.callTool('add_memory', {
      content: 'Decision: SealedInitMarker4412 only use internal VPC endpoints'
    });
    await sessInitSealed.close();

    const hookSealed = spawnSync(process.execPath, [HOOK_JS], {
      cwd: sealedInitRepo,
      input: JSON.stringify({
        hook_event_name: 'SessionStart',
        source: 'compact',
        cwd: sealedInitRepo,
        session_id: 'sealed-hook-1'
      }),
      encoding: 'utf8',
      timeout: 30000,
      env: { ...cliEnv, SCOPEKEEP_HOOK_DISABLE_HTTP: '1' }
    });
    assert.equal(hookSealed.status, 0, hookSealed.stderr);
    const hookOut = JSON.parse(hookSealed.stdout.trim());
    const injected = hookOut.hookSpecificOutput?.additionalContext || '';
    assert.match(injected, /SealedInitMarker4412/);
    assert.doesNotMatch(injected, /GlobalUserMarker8821/, 'sealed hook must never inject global preferences');
  } finally {
    await sessEnvSealed.close();
    if (sessShared) await sessShared.close();
    if (sessRepoConfigSealed) await sessRepoConfigSealed.close();
    if (sessInitSealed) await sessInitSealed.close();
    removeTempDir(base);
  }
});

test('#44/#37 sealed mode read tools (get_recent_memories, get_memories_as_of, get_important_memories, search_by_entity) stay strictly project-only and reject scope="global"', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-sealed-reads-'));
  const homeDir = join(base, 'home');
  const freshSealedRepo = join(base, 'fresh-sealed-repo');
  const sharedRepo = join(base, 'shared-repo');
  const configSealedRepo = join(base, 'config-sealed-repo');
  for (const d of [homeDir, freshSealedRepo, sharedRepo, configSealedRepo]) {
    mkdirSync(d, { recursive: true });
  }

  const globalDbPath = join(homeDir, '.scopekeep', 'global', 'scopekeep-global.db');
  const globalKeyPath = join(homeDir, '.scopekeep', 'global', 'scopekeep.key');

  const sessFresh = startMcpSession(freshSealedRepo, homeDir, {
    SCOPEKEEP_SEALED: '1',
    SCOPEKEEP_TOOL_PROFILE: 'full'
  });
  let sessShared = null;
  let sessConfigSealed = null;

  try {
    // 1. Fresh sealed process (no global DB exists yet): all 4 tools work project-only, reject scope="global", and never create global DB/key
    await sessFresh.init();
    const freshProj = await sessFresh.callTool('add_memory', {
      content: 'Decision: FreshSealedRule4401 enforce strict TLS 1.3 everywhere',
      importance: 0.9
    });
    assert.equal(freshProj.success, true);
    assert.equal(freshProj.mode, 'sealed');
    assert.equal((await sessFresh.callTool('add_entity', { name: 'shared-style', type: 'concept' })).success, true);
    assert.equal((await sessFresh.callTool('link_entity_memory', { entity_name: 'shared-style', memory_ref: freshProj.ref })).success, true);

    const asOfFuture = new Date(Date.now() + 5000).toISOString();
    const fourReadCalls = [
      ['get_recent_memories', { limit: 10 }],
      ['get_memories_as_of', { as_of: asOfFuture, limit: 50 }],
      ['get_important_memories', { limit: 10 }],
      ['search_by_entity', { entity_name: 'shared-style' }]
    ];

    for (const [toolName, baseArgs] of fourReadCalls) {
      const autoRes = await sessFresh.callTool(toolName, { ...baseArgs, scope: 'auto', verbose: true });
      assert.equal(autoRes.mode, 'sealed', `${toolName} must report sealed mode`);
      assert.equal(autoRes.memories.length, 1, `${toolName} must return only project row: ${JSON.stringify(autoRes)}`);
      assert.equal(autoRes.memories[0].ref, freshProj.ref);
      assert.equal(autoRes.memories[0].scope, 'project');
      assert.equal(autoRes.overridden_global, undefined);

      const globalErr = await sessFresh.callTool(toolName, { ...baseArgs, scope: 'global' });
      assert.match(globalErr.error || '', /sealed mode/i, `${toolName} with scope="global" must error in sealed mode: ${JSON.stringify(globalErr)}`);
    }

    assert.equal(existsSync(globalDbPath), false, 'fresh sealed process must never create global DB');
    assert.equal(existsSync(globalKeyPath), false, 'fresh sealed process must never create global key');
    await sessFresh.close();

    // 2. Seed global memories + global entities from a shared workspace so global DB now exists on disk
    sessShared = startMcpSession(sharedRepo, homeDir, { SCOPEKEEP_TOOL_PROFILE: 'full' });
    await sessShared.init();
    const globalSeed = await sessShared.callTool('add_memory', {
      content: 'Preference: GlobalSealedLeakProbe991 use tabs for indentation',
      scope: 'global',
      importance: 0.99
    });
    assert.equal(globalSeed.success, true);
    assert.equal(existsSync(globalDbPath), true, 'shared workspace should lazily create global DB');
    assert.equal((await sessShared.callTool('add_entity', { name: 'shared-style', type: 'concept', scope: 'global' })).success, true);
    assert.equal((await sessShared.callTool('link_entity_memory', { entity_name: 'shared-style', memory_ref: globalSeed.ref, scope: 'global' })).success, true);
    assert.equal((await sessShared.callTool('add_entity', { name: 'global-only-style', type: 'concept', scope: 'global' })).success, true);
    assert.equal((await sessShared.callTool('link_entity_memory', { entity_name: 'global-only-style', memory_ref: globalSeed.ref, scope: 'global' })).success, true);
    await sessShared.close();

    // 3. Sealed via .scopekeep.json must return only project rows across all 4 tools and reject scope="global"
    writeFileSync(join(configSealedRepo, '.scopekeep.json'), JSON.stringify({ sealed: true }, null, 2) + '\n');
    sessConfigSealed = startMcpSession(configSealedRepo, homeDir, { SCOPEKEEP_TOOL_PROFILE: 'full' });
    await sessConfigSealed.init();

    const sealedProj = await sessConfigSealed.callTool('add_memory', {
      content: 'Rule: SealedRepo4402 always use spaces in confidential client code',
      importance: 0.8
    });
    assert.equal(sealedProj.success, true);
    assert.equal(sealedProj.mode, 'sealed');
    assert.equal((await sessConfigSealed.callTool('add_entity', { name: 'shared-style', type: 'concept' })).success, true);
    assert.equal((await sessConfigSealed.callTool('link_entity_memory', { entity_name: 'shared-style', memory_ref: sealedProj.ref })).success, true);

    const asOfAfterSeed = new Date(Date.now() + 5000).toISOString();
    const sealedCalls = [
      ['get_recent_memories', { limit: 10 }],
      ['get_memories_as_of', { as_of: asOfAfterSeed, limit: 50 }],
      ['get_important_memories', { limit: 10 }],
      ['search_by_entity', { entity_name: 'shared-style' }]
    ];

    for (const [toolName, baseArgs] of sealedCalls) {
      const autoRes = await sessConfigSealed.callTool(toolName, { ...baseArgs, scope: 'auto', verbose: true });
      assert.equal(autoRes.mode, 'sealed');
      assert.equal(autoRes.memories.length, 1, `${toolName} must return only sealed project memory: ${JSON.stringify(autoRes)}`);
      assert.equal(autoRes.memories[0].ref, sealedProj.ref);
      assert.equal(autoRes.memories.some(m => m.scope === 'global' || m.content.includes('GlobalSealedLeakProbe991')), false);
      assert.equal(autoRes.overridden_global, undefined);

      const globalErr = await sessConfigSealed.callTool(toolName, { ...baseArgs, scope: 'global' });
      assert.match(globalErr.error || '', /sealed mode/i, `${toolName} scope="global" must fail in .scopekeep.json sealed repo`);
    }

    const hiddenGlobalEntity = await sessConfigSealed.callTool('search_by_entity', {
      entity_name: 'global-only-style',
      scope: 'auto'
    });
    assert.match(hiddenGlobalEntity.error || '', /not found/i, 'global-only entity must not leak in sealed mode');
  } finally {
    await sessFresh.close();
    if (sessShared) await sessShared.close();
    if (sessConfigSealed) await sessConfigSealed.close();
    removeTempDir(base);
  }
});

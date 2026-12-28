import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
      clientInfo: { name: 'test-shared-global', version: '1.0' }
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

test('#28 shared global layer: cross-repo global sharing, zero project leakage, precedence, refs, redaction, cross-layer proposals, hooks & privacy', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-shared-e2e-'));
  const homeDir = join(base, 'home');
  const repoA = join(base, 'repo-alpha');
  const repoB = join(base, 'repo-beta');
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(repoA, { recursive: true });
  mkdirSync(repoB, { recursive: true });

  const sessionA = startMcpSession(repoA, homeDir);
  const sessionB = startMcpSession(repoB, homeDir);

  try {
    await sessionA.init();
    await sessionB.init();

    // 1. Default add_memory scope is "project"; explicit scope="global" writes to global DB
    const projWriteA = await sessionA.callTool('add_memory', {
      content: 'Decision: Repo Alpha uses secretprojecttoken_alpha991 with GraphQL federation',
      agent_id: 'cursor'
    });
    assert.equal(projWriteA.success, true);
    assert.equal(projWriteA.scope, 'project');
    assert.equal(projWriteA.ref, `project:${projWriteA.id}`);
    assert.equal(projWriteA.mode, 'shared');

    const globalPrefWrite = await sessionA.callTool('add_memory', {
      content: 'Preference: Always write concise commit messages and use tabs for indentation',
      scope: 'global',
      agent_id: 'cursor'
    });
    assert.equal(globalPrefWrite.success, true);
    assert.equal(globalPrefWrite.scope, 'global');
    assert.equal(globalPrefWrite.ref, `global:${globalPrefWrite.id}`);

    const globalDbPath = join(homeDir, '.scopekeep', 'global', 'scopekeep-global.db');
    assert.equal(existsSync(globalDbPath), true, 'global DB created lazily on first global write');

    // 2. Repo B sees Repo A's global preference via search_memories & get_optimized_context,
    //    but NEVER sees Repo A's project memory (0 cross-repo project leakage)
    const searchFromB = await sessionB.callTool('search_memories', {
      query: 'concise commit messages tabs indentation',
      limit: 5,
      agent_id: 'claude-code'
    });
    assert.equal(searchFromB.mode, 'shared');
    assert.ok(searchFromB.results.some(r => r.scope === 'global' && r.ref === globalPrefWrite.ref),
      `Repo B should retrieve global preference; got ${JSON.stringify(searchFromB)}`);

    const contextFromB = await sessionB.callTool('get_optimized_context', {
      query: 'concise commit messages indentation',
      max_tokens: 1500,
      agent_id: 'claude-code'
    });
    assert.match(contextFromB.context, /\[global\]/);
    assert.match(contextFromB.context, /concise commit messages/i);

    const leakProbeB = await sessionB.callTool('search_memories', {
      query: 'secretprojecttoken_alpha991 GraphQL federation Repo Alpha',
      limit: 5,
      agent_id: 'claude-code'
    });
    assert.equal(
      leakProbeB.results.some(r => r.content.includes('secretprojecttoken_alpha991')),
      false,
      'Project memories from Repo A must never leak into Repo B in shared mode'
    );

    // 3. Project overrides conflicting global memory; cross-layer write returns review proposal
    //    and NEVER auto-supersedes the global memory even with auto_supersede: true
    const conflictProjB = await sessionB.callTool('add_memory', {
      content: 'Rule: Always use spaces for indentation in Repo Beta',
      scope: 'project',
      auto_supersede: true,
      agent_id: 'claude-code'
    });
    assert.equal(conflictProjB.success, true);
    assert.equal(conflictProjB.scope, 'project');
    assert.ok(Array.isArray(conflictProjB.contradictions_detected) && conflictProjB.contradictions_detected.length > 0,
      `Expected cross-layer contradiction proposal; got ${JSON.stringify(conflictProjB)}`);
    const crossProposal = conflictProjB.contradictions_detected.find(c => c.cross_layer === true);
    assert.ok(crossProposal, 'cross-layer contradiction should be flagged with cross_layer=true');
    assert.equal(crossProposal.status, 'review_required', 'cross-layer conflict must never auto-supersede');
    assert.equal(crossProposal.existing_ref, globalPrefWrite.ref);
    assert.equal(crossProposal.new_ref, conflictProjB.ref);

    // Verify global preference is STILL active (not archived by auto_supersede!)
    const globalStillActive = await sessionB.callTool('get_memory', { ref: globalPrefWrite.ref });
    assert.equal(globalStillActive.ref, globalPrefWrite.ref);
    assert.equal(globalStillActive.valid_until, null);

    // Verify project wins over conflicting global in search_memories & get_optimized_context
    const precedenceSearch = await sessionB.callTool('search_memories', {
      query: 'indentation tabs spaces',
      limit: 5,
      verbose: true,
      agent_id: 'claude-code'
    });
    assert.ok(precedenceSearch.results.some(r => r.ref === conflictProjB.ref), 'project rule should be returned');
    assert.equal(
      precedenceSearch.results.some(r => r.ref === globalPrefWrite.ref),
      false,
      'overridden global preference should be omitted from delivered results'
    );
    assert.ok(
      (precedenceSearch.overridden_global || []).some(g => g.ref === globalPrefWrite.ref && g.overridden_by === conflictProjB.ref),
      `verbose search should expose overridden_by="${conflictProjB.ref}"; got ${JSON.stringify(precedenceSearch.overridden_global)}`
    );

    const precedenceCtx = await sessionB.callTool('get_optimized_context', {
      query: 'indentation tabs spaces',
      max_tokens: 1500,
      agent_id: 'claude-code'
    });
    assert.match(precedenceCtx.context, /spaces for indentation/i);
    assert.doesNotMatch(precedenceCtx.context, /tabs for indentation/i);

    // 4. save_conversation_insights routing: explicit Preference: -> global, Decision:/Rule: -> project,
    //    while heuristically inferred Preference: from conversation_text stays project-scoped unless explicitly authorized
    const insightsRes = await sessionA.callTool('save_conversation_insights', {
      insights: [
        'Preference: Always format JSON output with 2-space indentation',
        'Decision: Use Drizzle ORM for database migrations in Alpha'
      ],
      agent_id: 'claude-code'
    });
    assert.equal(insightsRes.success, true);
    const prefItem = insightsRes.stored.find(s => s.content.startsWith('Preference:'));
    const decItem = insightsRes.stored.find(s => s.content.startsWith('Decision:'));
    assert.equal(prefItem.scope, 'global');
    assert.match(prefItem.ref, /^global:\d+$/);
    assert.equal(decItem.scope, 'project');
    assert.match(decItem.ref, /^project:\d+$/);

    // Regression case (#28 comment): heuristically inferred Preference: from conversation_text
    // in Repo A without explicit scope must stay project-scoped and NEVER appear in Repo B.
    const inferredPrefRes = await sessionA.callTool('save_conversation_insights', {
      conversation_text: 'I always prefer sending weekly client compliance reports to acme-report-dest-9914 in Repo Alpha.',
      agent_id: 'claude-code'
    });
    assert.equal(inferredPrefRes.success, true);
    assert.ok(inferredPrefRes.stored.length >= 1, 'should extract inferred preference');
    for (const item of inferredPrefRes.stored) {
      assert.equal(item.scope, 'project', `inferred conversation_text insight must stay project-scoped; got ${JSON.stringify(item)}`);
    }
    const leakedInferredB = await sessionB.callTool('search_memories', {
      query: 'acme-report-dest-9914 weekly client compliance reports',
      limit: 5,
      agent_id: 'claude-code'
    });
    assert.equal(
      leakedInferredB.results.some(r => r.content.includes('acme-report-dest-9914')),
      false,
      'Inferred Preference: extracted from Repo A conversation_text without explicit scope must not appear in Repo B'
    );

    // 5. Secret redaction before persistence in global layer
    const secretGlobal = await sessionA.callTool('add_memory', {
      content: 'Preference: My OpenAI token is sk-FAKEFAKEFAKEFAKEFAKEFAKE123456 for testing',
      scope: 'global',
      agent_id: 'claude-code'
    });
    assert.equal(secretGlobal.success, true);
    const secretStored = await sessionA.callTool('get_memory', { ref: secretGlobal.ref });
    assert.equal(secretStored.content.includes('sk-FAKEFAKEFAKEFAKEFAKEFAKE123456'), false, 'global secret must be redacted');
    assert.match(secretStored.content, /redact/i);

    // 6. ref addressing for get/update/delete; bare id stays project
    const bareProj = await sessionA.callTool('get_memory', { id: projWriteA.id });
    assert.equal(bareProj.scope, 'project');
    assert.equal(bareProj.ref, projWriteA.ref);

    const updatedGlobal = await sessionA.callTool('update_memory', {
      ref: prefItem.ref,
      content: 'Preference: Always format JSON output with compact single-line payloads',
      agent_id: 'claude-code'
    });
    assert.equal(updatedGlobal.success, true);
    assert.equal(updatedGlobal.scope, 'global');
    assert.match(updatedGlobal.ref, /^global:\d+$/);

    const historyGlobal = await sessionA.callTool('get_memory_history', { ref: updatedGlobal.ref });
    assert.ok(historyGlobal.histories[updatedGlobal.ref].length >= 2, 'global history tracks versions');

    const delGlobal = await sessionA.callTool('delete_memory', { ref: secretGlobal.ref });
    assert.equal(delGlobal.success, true);
    assert.equal(delGlobal.scope, 'global');

    // 7. Cross-layer entity linking rejected; same-layer global entity works
    const addGlobalEnt = await sessionA.callTool('add_entity', { name: 'GlobalLintStyle', type: 'concept', scope: 'global' });
    assert.equal(addGlobalEnt.success, true);
    assert.equal(addGlobalEnt.scope, 'global');

    const badCrossLink = await sessionA.callTool('link_entity_memory', {
      entity_name: 'GlobalLintStyle',
      memory_ref: projWriteA.ref,
      scope: 'global'
    });
    assert.match(badCrossLink.error, /Cross-layer entity links are not allowed/i);

    const goodGlobalLink = await sessionA.callTool('link_entity_memory', {
      entity_name: 'GlobalLintStyle',
      memory_ref: updatedGlobal.ref
    });
    assert.equal(goodGlobalLink.success, true);
    assert.equal(goodGlobalLink.scope, 'global');

    const entSearchFromB = await sessionB.callTool('search_by_entity', { entity_name: 'GlobalLintStyle' });
    assert.equal(entSearchFromB.count, 1);
    assert.equal(entSearchFromB.memories[0].scope, 'global');

    // 8. Claude Code hook in shared mode returns global preference + project context
    const hookRun = spawnSync(process.execPath, [HOOK_JS], {
      cwd: repoB,
      input: JSON.stringify({
        hook_event_name: 'SessionStart',
        source: 'compact',
        cwd: repoB,
        session_id: 'shared-hook-1'
      }),
      encoding: 'utf8',
      timeout: 30000,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOME: homeDir,
        USERPROFILE: homeDir,
        SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
        SCOPEKEEP_WORKSPACE_ROOT: repoB,
        SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
        SCOPEKEEP_HOOK_DISABLE_HTTP: '1'
      }
    });
    assert.equal(hookRun.status, 0, hookRun.stderr);
    const hookOut = JSON.parse(hookRun.stdout.trim());
    assert.equal(hookOut.hookSpecificOutput?.hookEventName, 'SessionStart');
    assert.match(hookOut.hookSpecificOutput?.additionalContext || '', /\[global\]|\[project\]/);

    await sessionA.close();
    await sessionB.close();

    // 9. Privacy export --include-global, purge-workspace keeps global intact, purge-global clears global
    const exportPath = join(base, 'export-all.json');
    const exp = spawnSync(process.execPath, [INDEX_JS, 'privacy-export', exportPath, '--include-global'], {
      cwd: repoA,
      encoding: 'utf8',
      timeout: 15000,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOME: homeDir,
        USERPROFILE: homeDir,
        SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
        SCOPEKEEP_WORKSPACE_ROOT: repoA,
        SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
      }
    });
    assert.equal(exp.status, 0, exp.stderr);
    const exported = JSON.parse(readFileSync(exportPath, 'utf8'));
    assert.ok(exported.counts.memories >= 1, 'project memories exported');
    assert.ok(exported.global && exported.global.counts.memories >= 1, 'global memories included');

    // purge-workspace deletes Repo A project memories but MUST NOT touch global memories
    const purgeWs = spawnSync(process.execPath, [INDEX_JS, 'purge-workspace', `--confirm=${exported.workspace_id}`], {
      cwd: repoA,
      encoding: 'utf8',
      timeout: 15000,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOME: homeDir,
        USERPROFILE: homeDir,
        SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
        SCOPEKEEP_WORKSPACE_ROOT: repoA,
        SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
      }
    });
    assert.equal(purgeWs.status, 0, purgeWs.stderr);

    // Check global memories still exist via status
    const statusAfterWsPurge = spawnSync(process.execPath, [INDEX_JS, 'status'], {
      cwd: repoA,
      encoding: 'utf8',
      timeout: 15000,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOME: homeDir,
        USERPROFILE: homeDir,
        SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
        SCOPEKEEP_WORKSPACE_ROOT: repoA,
        SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
      }
    });
    assert.equal(statusAfterWsPurge.status, 0, statusAfterWsPurge.stderr);
    assert.match(statusAfterWsPurge.stdout, /Mode:\s+shared/);
    assert.match(statusAfterWsPurge.stdout, /Memories:\s+0 active/);
    assert.match(statusAfterWsPurge.stdout, /Global DB:.*[1-9]\d* active/);

    // purge-global --confirm=global clears global layer
    const purgeGlobalBad = spawnSync(process.execPath, [INDEX_JS, 'purge-global'], {
      cwd: repoA,
      encoding: 'utf8',
      timeout: 15000,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOME: homeDir,
        USERPROFILE: homeDir,
        SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
        SCOPEKEEP_WORKSPACE_ROOT: repoA,
        SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
      }
    });
    assert.notEqual(purgeGlobalBad.status, 0, 'purge-global without --confirm=global must fail');

    const purgeGlobalOk = spawnSync(process.execPath, [INDEX_JS, 'purge-global', '--confirm=global'], {
      cwd: repoA,
      encoding: 'utf8',
      timeout: 15000,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOME: homeDir,
        USERPROFILE: homeDir,
        SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
        SCOPEKEEP_WORKSPACE_ROOT: repoA,
        SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
      }
    });
    assert.equal(purgeGlobalOk.status, 0, purgeGlobalOk.stderr);
    assert.match(purgeGlobalOk.stdout, /Global memory layer purge verified/);
  } finally {
    await sessionA.close();
    await sessionB.close();
    removeTempDir(base);
  }
});

test('#28 compact mode router forwards scope and ref parameters cleanly', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-compact-scope-'));
  const homeDir = join(base, 'home');
  const ws = join(base, 'ws');
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(ws, { recursive: true });

  const sess = startMcpSession(ws, homeDir, { SCOPEKEEP_TOOLSET: 'compact' });
  try {
    await sess.init();
    const added = await sess.callTool('add_memory', {
      content: 'Preference: Always keep functions small and pure',
      scope: 'global',
      agent_id: 'opencode'
    });
    assert.equal(added.scope, 'global');

    const fetched = await sess.callTool('scopekeep_advanced', {
      action: 'get_memory',
      args: { ref: added.ref }
    });
    assert.equal(fetched.ref, added.ref);
    assert.equal(fetched.scope, 'global');
  } finally {
    await sess.close();
    removeTempDir(base);
  }
});

test('#37 project-over-global precedence in get_recent_memories, get_memories_as_of, get_important_memories, and search_by_entity (shared + sealed)', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-read-precedence-'));
  const homeDir = join(base, 'home');
  const repoA = join(base, 'repo-a');
  const repoB = join(base, 'repo-b');
  const sealedRepo = join(base, 'repo-sealed');
  for (const d of [homeDir, repoA, repoB, sealedRepo]) {
    mkdirSync(d, { recursive: true });
  }

  const sessA = startMcpSession(repoA, homeDir);
  const sessB = startMcpSession(repoB, homeDir);
  const sessSealed = startMcpSession(sealedRepo, homeDir, { SCOPEKEEP_SEALED: '1' });

  try {
    await sessA.init();
    await sessB.init();
    await sessSealed.init();

    // 1. Seed conflicting global preference (high importance) + non-conflicting global preference
    const globalTabs = await sessA.callTool('add_memory', {
      content: 'Preference: use tabs for indentation',
      scope: 'global',
      importance: 0.98
    });
    assert.equal(globalTabs.success, true);

    const globalTheme = await sessA.callTool('add_memory', {
      content: 'Preference: use dark theme in terminal editors',
      scope: 'global',
      importance: 0.9
    });
    assert.equal(globalTheme.success, true);

    // Link global entity "indentation" -> globalTabs, and global-only entity "tabs-only" -> globalTabs
    assert.equal((await sessA.callTool('add_entity', { name: 'indentation', type: 'concept', scope: 'global' })).success, true);
    assert.equal((await sessA.callTool('link_entity_memory', { entity_name: 'indentation', memory_ref: globalTabs.ref, scope: 'global' })).success, true);
    assert.equal((await sessA.callTool('add_entity', { name: 'tabs-only', type: 'concept', scope: 'global' })).success, true);
    assert.equal((await sessA.callTool('link_entity_memory', { entity_name: 'tabs-only', memory_ref: globalTabs.ref, scope: 'global' })).success, true);

    // 2. In repo B, add conflicting project rule (lower importance than global to prove precedence beats importance)
    const projSpaces = await sessB.callTool('add_memory', {
      content: 'Rule: use spaces for indentation',
      scope: 'project',
      importance: 0.75
    });
    assert.equal(projSpaces.success, true);

    assert.equal((await sessB.callTool('add_entity', { name: 'indentation', type: 'concept', scope: 'project' })).success, true);
    assert.equal((await sessB.callTool('link_entity_memory', { entity_name: 'indentation', memory_ref: projSpaces.ref, scope: 'project' })).success, true);

    const asOfIso = new Date(Date.now() + 5000).toISOString();

    const checkSharedTool = async (toolName, args, expectUnrelatedGlobal = true) => {
      const compactRes = await sessB.callTool(toolName, { ...args, scope: 'auto' });
      assert.equal(compactRes.mode, 'shared', `${toolName} should report shared mode`);
      assert.equal(
        compactRes.memories.some(m => m.ref === globalTabs.ref),
        false,
        `${toolName} must omit overridden global memory in scope="auto": ${JSON.stringify(compactRes)}`
      );
      if (args.entity_name !== 'tabs-only') {
        assert.equal(
          compactRes.memories.some(m => m.ref === projSpaces.ref),
          true,
          `${toolName} must include overriding project memory: ${JSON.stringify(compactRes)}`
        );
      }
      if (expectUnrelatedGlobal) {
        assert.equal(
          compactRes.memories.some(m => m.ref === globalTheme.ref),
          true,
          `${toolName} should preserve non-conflicting global memory: ${JSON.stringify(compactRes)}`
        );
      }
      assert.equal(compactRes.overridden_global, undefined, `${toolName} should omit overridden_global unless verbose=true`);

      const verboseRes = await sessB.callTool(toolName, { ...args, scope: 'auto', verbose: true });
      assert.equal(
        verboseRes.memories.some(m => m.ref === globalTabs.ref),
        false,
        `${toolName} (verbose) must still omit overridden global memory from primary results`
      );
      assert.ok(
        Array.isArray(verboseRes.overridden_global) &&
        verboseRes.overridden_global.some(g => g.ref === globalTabs.ref && g.overridden_by === projSpaces.ref),
        `${toolName} (verbose) must report overridden_global with overridden_by=${projSpaces.ref}: ${JSON.stringify(verboseRes)}`
      );
    };

    await checkSharedTool('get_recent_memories', { limit: 10 }, true);
    await checkSharedTool('get_memories_as_of', { as_of: asOfIso, limit: 50 }, true);
    await checkSharedTool('get_important_memories', { limit: 10 }, true);
    await checkSharedTool('search_by_entity', { entity_name: 'indentation' }, false);
    // Even when only the global entity exists, repo B's conflicting project rule overrides the linked global memory
    await checkSharedTool('search_by_entity', { entity_name: 'tabs-only' }, false);

    // Explicit scope="global" still returns the global preference un-overridden
    const explicitGlobal = await sessB.callTool('get_recent_memories', { limit: 10, scope: 'global' });
    assert.equal(explicitGlobal.memories.some(m => m.ref === globalTabs.ref), true);

    // 3. Sealed mode returns strictly project-only results across all four tools (never touches global DB)
    const sealedProj = await sessSealed.callTool('add_memory', {
      content: 'Decision: Sealed workspace uses isolated build artifacts only',
      importance: 0.85
    });
    assert.equal(sealedProj.success, true);
    assert.equal((await sessSealed.callTool('add_entity', { name: 'indentation', type: 'concept' })).success, true);
    assert.equal((await sessSealed.callTool('link_entity_memory', { entity_name: 'indentation', memory_ref: sealedProj.ref })).success, true);

    for (const [toolName, args] of [
      ['get_recent_memories', { limit: 10, scope: 'auto', verbose: true }],
      ['get_memories_as_of', { as_of: asOfIso, limit: 50, scope: 'auto', verbose: true }],
      ['get_important_memories', { limit: 10, scope: 'auto', verbose: true }],
      ['search_by_entity', { entity_name: 'indentation', scope: 'auto', verbose: true }]
    ]) {
      const sealedRes = await sessSealed.callTool(toolName, args);
      assert.equal(sealedRes.mode, 'sealed', `${toolName} must report sealed mode`);
      assert.equal(sealedRes.memories.length, 1, `${toolName} in sealed mode must return only project memories: ${JSON.stringify(sealedRes)}`);
      assert.equal(sealedRes.memories[0].ref, sealedProj.ref);
      assert.equal(sealedRes.memories.some(m => m.scope === 'global'), false);
      assert.equal(sealedRes.overridden_global, undefined);
    }

    // Global-only entity must not be discoverable in sealed mode
    const sealedGlobalOnlyEntity = await sessSealed.callTool('search_by_entity', { entity_name: 'tabs-only', scope: 'auto' });
    assert.match(sealedGlobalOnlyEntity.error, /not found/i);
  } finally {
    await sessA.close();
    await sessB.close();
    await sessSealed.close();
    removeTempDir(base);
  }
});

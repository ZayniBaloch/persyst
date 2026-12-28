import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_JS = join(REPO, 'index.js');
const HOOK_SCRIPT = join(REPO, 'hooks', 'persyst-hook.js');
const SETUP_SCRIPT = join(REPO, 'bin', 'setup.js');

function cleanupDir(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch { /* best-effort Windows temp cleanup */ }
}

test('#27 SessionStart with source="compact" re-injects stored decision via additionalContext', () => {
  const tempHome = mkdtempSync(join(tmpdir(), 'scopekeep-compact-home-'));
  const workspace = mkdtempSync(join(tmpdir(), 'scopekeep-compact-ws-'));
  const dbPath = join(tempHome, 'compact-test.db');
  const decision = 'Decision: Always store payment idempotency keys in PostgreSQL with a 24h TTL';

  const dbUrl = pathToFileURL(join(REPO, 'src', 'database.js')).href;
  const embUrl = pathToFileURL(join(REPO, 'src', 'embeddings.js')).href;
  try {
  // Seed a real database with a distinctive decision using an isolated child process
  const seedScript = `
    import { insertMemory, insertVector, closeDatabase } from ${JSON.stringify(dbUrl)};
    import { generateEmbedding } from ${JSON.stringify(embUrl)};
    const content = ${JSON.stringify(decision)};
    const id = insertMemory(content, 1.0, { source_type: 'agent', source_id: 'claude-code' }, 'shared');
    const emb = await generateEmbedding(content);
    insertVector(id, emb);
    closeDatabase();
  `;

  const seed = spawnSync(process.execPath, ['--input-type=module', '-e', seedScript], {
    cwd: workspace,
    encoding: 'utf8',
    timeout: 30000,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOME: tempHome,
      USERPROFILE: tempHome,
      SCOPEKEEP_DIR: join(tempHome, '.scopekeep'),
      SCOPEKEEP_DB: dbPath,
      SCOPEKEEP_WORKSPACE_ROOT: workspace,
      SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
    }
  });
  assert.equal(seed.status, 0, `seed failed: ${seed.stderr}`);

  const payload = JSON.stringify({
    hook_event_name: 'SessionStart',
    source: 'compact',
    cwd: workspace,
    session_id: 'compact-session-1'
  });

  const hookRun = spawnSync(process.execPath, [HOOK_SCRIPT], {
    cwd: workspace,
    input: payload,
    encoding: 'utf8',
    timeout: 30000,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOME: tempHome,
      USERPROFILE: tempHome,
      SCOPEKEEP_DIR: join(tempHome, '.scopekeep'),
      SCOPEKEEP_DB: dbPath,
      SCOPEKEEP_WORKSPACE_ROOT: workspace,
      SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
      SCOPEKEEP_HOOK_DISABLE_HTTP: '1'
    }
  });

  assert.equal(hookRun.status, 0, `hook exited non-zero: ${hookRun.stderr}`);
  const parsed = JSON.parse(hookRun.stdout.trim());
  assert.equal(parsed.hookSpecificOutput?.hookEventName, 'SessionStart');
  assert.equal(typeof parsed.hookSpecificOutput?.additionalContext, 'string');
  assert.ok(parsed.hookSpecificOutput.additionalContext.length > 0, 'additionalContext should be non-empty');
  assert.match(parsed.hookSpecificOutput.additionalContext, /re-injected after compaction/i);
  assert.match(parsed.hookSpecificOutput.additionalContext, /idempotency keys in PostgreSQL/i);
  } finally {
    cleanupDir(tempHome);
    cleanupDir(workspace);
  }
});

test('#27 PostCompact input returns valid empty JSON without throwing or duplicating injection', () => {
  const tempHome = mkdtempSync(join(tmpdir(), 'scopekeep-postcompact-home-'));
  const workspace = mkdtempSync(join(tmpdir(), 'scopekeep-postcompact-ws-'));

  const payload = JSON.stringify({
    hook_event_name: 'PostCompact',
    cwd: workspace,
    session_id: 'compact-session-2'
  });

  const hookRun = spawnSync(process.execPath, [HOOK_SCRIPT], {
    cwd: workspace,
    input: payload,
    encoding: 'utf8',
    timeout: 15000,
    env: {
      ...process.env,
      HOME: tempHome,
      USERPROFILE: tempHome,
      SCOPEKEEP_DIR: join(tempHome, '.scopekeep'),
      SCOPEKEEP_WORKSPACE_ROOT: workspace,
      SCOPEKEEP_HOOK_DISABLE_HTTP: '1'
    }
  });

  assert.equal(hookRun.status, 0, `PostCompact hook failed: ${hookRun.stderr}`);
  const parsed = JSON.parse(hookRun.stdout.trim());
  assert.deepEqual(parsed, {}, 'PostCompact should return {} and not attempt context injection');
  assert.match(hookRun.stderr, /SessionStart source="compact"/);
  rmSync(tempHome, { recursive: true, force: true });
  rmSync(workspace, { recursive: true, force: true });
});

test('#27 setup registers SessionStart covering compact, is idempotent, and upgrades legacy PostCompact cleanly', async () => {
  const { mergeHookSettings, matcherAllowsCompact } = await import('../bin/setup.js');

  assert.equal(matcherAllowsCompact(''), true);
  assert.equal(matcherAllowsCompact(undefined), true);
  assert.equal(matcherAllowsCompact('*'), true);
  assert.equal(matcherAllowsCompact('compact'), true);
  assert.equal(matcherAllowsCompact('startup|compact'), true);
  assert.equal(matcherAllowsCompact('startup'), false);

  const tempHome = mkdtempSync(join(tmpdir(), 'scopekeep-setup-home-'));
  const claudeDir = join(tempHome, '.claude');
  mkdirSync(claudeDir, { recursive: true });
  const settingsPath = join(claudeDir, 'settings.json');

  // Seed existing user settings including a third-party hook and a legacy ScopeKeep PostCompact entry
  writeFileSync(settingsPath, JSON.stringify({
    theme: 'dark',
    hooks: {
      SessionStart: [
        { matcher: 'startup', hooks: [{ type: 'command', command: 'echo user-startup' }] }
      ],
      PostCompact: [
        { matcher: '', hooks: [{ type: 'command', command: 'node "/old/persyst-hook.js"' }] },
        { matcher: '', hooks: [{ type: 'command', command: 'echo user-postcompact' }] }
      ]
    }
  }, null, 2));

  const runSetupOnce = () => spawnSync(process.execPath, [SETUP_SCRIPT], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 15000,
    env: {
      ...process.env,
      HOME: tempHome,
      USERPROFILE: tempHome,
      SCOPEKEEP_DIR: join(tempHome, '.scopekeep')
    }
  });

  const first = runSetupOnce();
  assert.equal(first.status, 0, first.stderr);
  assert.ok(existsSync(join(tempHome, '.scopekeep', 'hooks', 'persyst-hook.js')));

  const afterFirst = JSON.parse(readFileSync(settingsPath, 'utf8'));
  assert.equal(afterFirst.theme, 'dark', 'existing top-level settings preserved');
  assert.equal(afterFirst.hooks.SessionStart.length, 2, 'user hook + ScopeKeep SessionStart hook');
  assert.equal(afterFirst.hooks.SessionStart[0].hooks[0].command, 'echo user-startup');
  assert.equal(afterFirst.hooks.SessionStart[1].matcher, '', 'empty matcher covers compact');
  assert.equal(afterFirst.hooks.PostCompact.length, 1, 'legacy ScopeKeep PostCompact removed, user PostCompact preserved');
  assert.equal(afterFirst.hooks.PostCompact[0].hooks[0].command, 'echo user-postcompact');

  // Re-running setup must not duplicate entries
  const second = runSetupOnce();
  assert.equal(second.status, 0, second.stderr);
  const afterSecond = JSON.parse(readFileSync(settingsPath, 'utf8'));
  assert.deepEqual(afterSecond, afterFirst, 'setup is idempotent');

  // Restrictive existing ScopeKeep SessionStart matcher ("startup") gets a dedicated "compact" matcher
  const restrictive = mergeHookSettings({
    hooks: {
      SessionStart: [
        { matcher: 'startup', hooks: [{ type: 'command', command: 'node "/x/persyst-hook.js"' }] }
      ]
    }
  }, '/x/persyst-hook.js');
  assert.equal(restrictive.hooks.SessionStart.length, 2);
  assert.equal(restrictive.hooks.SessionStart[1].matcher, 'compact');
});

test('#27 doctor inspectClaudeHooks reports compaction readiness accurately', async () => {
  const { inspectClaudeHooks } = await import('../bin/diagnostics.js');

  const emptyHome = mkdtempSync(join(tmpdir(), 'scopekeep-doc-empty-'));
  const missing = inspectClaudeHooks(emptyHome);
  assert.equal(missing.configured, false);
  assert.equal(missing.compaction_ready, false);

  // Legacy PostCompact only -> not compaction ready
  const legacyHome = mkdtempSync(join(tmpdir(), 'scopekeep-doc-legacy-'));
  mkdirSync(join(legacyHome, '.claude'), { recursive: true });
  writeFileSync(join(legacyHome, '.claude', 'settings.json'), JSON.stringify({
    hooks: {
      PostCompact: [{ matcher: '', hooks: [{ type: 'command', command: 'node "/x/persyst-hook.js"' }] }]
    }
  }));
  const legacy = inspectClaudeHooks(legacyHome);
  assert.equal(legacy.configured, true);
  assert.equal(legacy.compaction_ready, false);
  assert.equal(legacy.has_legacy_post_compact, true);

  // After running setup -> compaction ready
  const readyHome = mkdtempSync(join(tmpdir(), 'scopekeep-doc-ready-'));
  const setupRun = spawnSync(process.execPath, [SETUP_SCRIPT], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 15000,
    env: { ...process.env, HOME: readyHome, USERPROFILE: readyHome, SCOPEKEEP_DIR: join(readyHome, '.scopekeep') }
  });
  assert.equal(setupRun.status, 0, setupRun.stderr);
  const ready = inspectClaudeHooks(readyHome);
  assert.equal(ready.configured, true);
  assert.equal(ready.compaction_ready, true);
  assert.equal(ready.has_legacy_post_compact, false);

  cleanupDir(emptyHome);
  cleanupDir(legacyHome);
  cleanupDir(readyHome);
});

test('#27/#41 scopekeep setup, symlinked scopekeep-setup bin, and standalone copied hook work without node_modules', () => {
  const tempHome = mkdtempSync(join(tmpdir(), 'scopekeep-install-hook-home-'));
  const symlinkHome = mkdtempSync(join(tmpdir(), 'scopekeep-symlink-home-'));
  const binDir = mkdtempSync(join(tmpdir(), 'scopekeep-symlink-bin-'));
  const workspace = mkdtempSync(join(tmpdir(), 'scopekeep-install-hook-ws-'));
  const dbPath = join(tempHome, 'installed-hook.db');
  const decision = 'Decision: Installed standalone hook must re-inject memories without @modelcontextprotocol/sdk';
  const dbUrl = pathToFileURL(join(REPO, 'src', 'database.js')).href;
  const embUrl = pathToFileURL(join(REPO, 'src', 'embeddings.js')).href;

  try {
    // 1. `node index.js setup` (same path as `npx -y @zainbaluch/scopekeep@... setup`) must actually write files
    const cliSetup = spawnSync(process.execPath, [INDEX_JS, 'setup'], {
      cwd: workspace,
      encoding: 'utf8',
      timeout: 15000,
      env: {
        ...process.env,
        HOME: tempHome,
        USERPROFILE: tempHome,
        SCOPEKEEP_DIR: join(tempHome, '.scopekeep')
      }
    });
    assert.equal(cliSetup.status, 0, cliSetup.stderr);
    const installedHook = join(tempHome, '.scopekeep', 'hooks', 'persyst-hook.js');
    const installedPkg = join(tempHome, '.scopekeep', 'hooks', 'package.json');
    const claudeSettings = join(tempHome, '.claude', 'settings.json');
    assert.equal(existsSync(installedHook), true, 'scopekeep setup must copy persyst-hook.js');
    assert.equal(existsSync(installedPkg), true, 'scopekeep setup must write hooks/package.json with type: module');
    assert.equal(existsSync(claudeSettings), true, 'scopekeep setup must write ~/.claude/settings.json');
    assert.doesNotMatch(
      readFileSync(installedHook, 'utf8'),
      /@modelcontextprotocol\/sdk/,
      'installed standalone hook must not depend on @modelcontextprotocol/sdk'
    );

    // 2. Symlinked bin invocation (`scopekeep-setup` -> bin/setup.js) must also run setup (skip symlink creation only if OS forbids symlinks)
    const symlinkBin = join(binDir, 'scopekeep-setup');
    let symlinkCreated = false;
    try {
      symlinkSync(SETUP_SCRIPT, symlinkBin);
      symlinkCreated = true;
    } catch { /* Windows without developer mode may disallow file symlinks */ }
    if (symlinkCreated) {
      const symRun = spawnSync(process.execPath, [symlinkBin], {
        cwd: workspace,
        encoding: 'utf8',
        timeout: 15000,
        env: {
          ...process.env,
          HOME: symlinkHome,
          USERPROFILE: symlinkHome,
          SCOPEKEEP_DIR: join(symlinkHome, '.scopekeep')
        }
      });
      assert.equal(symRun.status, 0, symRun.stderr);
      assert.equal(
        existsSync(join(symlinkHome, '.scopekeep', 'hooks', 'persyst-hook.js')),
        true,
        'symlinked scopekeep-setup bin must install persyst-hook.js'
      );
      assert.equal(
        existsSync(join(symlinkHome, '.claude', 'settings.json')),
        true,
        'symlinked scopekeep-setup bin must write ~/.claude/settings.json'
      );
    }

    // 3. Seed DB and execute the COPIED standalone hook from outside the repo (zero node_modules in ancestor dirs)
    const seed = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { insertMemory, insertVector, closeDatabase } from ${JSON.stringify(dbUrl)};
         import { generateEmbedding } from ${JSON.stringify(embUrl)};
         const content = ${JSON.stringify(decision)};
         const id = insertMemory(content, 1.0, { source_type: 'agent', source_id: 'claude-code' }, 'shared');
         insertVector(id, await generateEmbedding(content));
         closeDatabase();`
      ],
      {
        cwd: workspace,
        encoding: 'utf8',
        timeout: 30000,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          HOME: tempHome,
          USERPROFILE: tempHome,
          SCOPEKEEP_DIR: join(tempHome, '.scopekeep'),
          SCOPEKEEP_DB: dbPath,
          SCOPEKEEP_WORKSPACE_ROOT: workspace,
          SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
        }
      }
    );
    assert.equal(seed.status, 0, `seed failed: ${seed.stderr}`);

    const installedHookRun = spawnSync(process.execPath, [installedHook], {
      cwd: workspace,
      input: JSON.stringify({
        hook_event_name: 'SessionStart',
        source: 'compact',
        cwd: workspace,
        session_id: 'installed-hook-session'
      }),
      encoding: 'utf8',
      timeout: 30000,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOME: tempHome,
        USERPROFILE: tempHome,
        SCOPEKEEP_DIR: join(tempHome, '.scopekeep'),
        SCOPEKEEP_DB: dbPath,
        SCOPEKEEP_WORKSPACE_ROOT: workspace,
        SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
        SCOPEKEEP_HOOK_DISABLE_HTTP: '1'
      }
    });
    assert.equal(installedHookRun.status, 0, `installed hook failed: ${installedHookRun.stderr}`);
    const parsed = JSON.parse(installedHookRun.stdout.trim());
    assert.equal(parsed.hookSpecificOutput?.hookEventName, 'SessionStart');
    assert.match(parsed.hookSpecificOutput?.additionalContext || '', /re-injected after compaction/i);
    assert.match(parsed.hookSpecificOutput?.additionalContext || '', /without @modelcontextprotocol\/sdk/i);
  } finally {
    cleanupDir(tempHome);
    cleanupDir(symlinkHome);
    cleanupDir(binDir);
    cleanupDir(workspace);
  }
});

test('#42 SessionStart compact and startup inject stored decision cleanly without spurious critical/security CAUTION or mismatched banner', () => {
  const tempHome = mkdtempSync(join(tmpdir(), 'scopekeep-q42-home-'));
  const workspace = mkdtempSync(join(tmpdir(), 'scopekeep-q42-ws-'));
  const emptyWorkspace = mkdtempSync(join(tmpdir(), 'scopekeep-q42-empty-'));
  const dbPath = join(tempHome, 'q42-test.db');
  const emptyDbPath = join(tempHome, 'q42-empty.db');
  const decision = 'Decision: ZEBRA-7731 all invoices must be rounded half-even in the billing service';
  const dbUrl = pathToFileURL(join(REPO, 'src', 'database.js')).href;
  const embUrl = pathToFileURL(join(REPO, 'src', 'embeddings.js')).href;

  try {
    const seed = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { insertMemory, insertVector, closeDatabase } from ${JSON.stringify(dbUrl)};
         import { generateEmbedding } from ${JSON.stringify(embUrl)};
         const content = ${JSON.stringify(decision)};
         const id = insertMemory(content, 1.0, { source_type: 'agent', source_id: 'claude-code' }, 'shared');
         insertVector(id, await generateEmbedding(content));
         closeDatabase();`
      ],
      {
        cwd: workspace,
        encoding: 'utf8',
        timeout: 30000,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          HOME: tempHome,
          USERPROFILE: tempHome,
          SCOPEKEEP_DIR: join(tempHome, '.scopekeep'),
          SCOPEKEEP_DB: dbPath,
          SCOPEKEEP_WORKSPACE_ROOT: workspace,
          SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
        }
      }
    );
    assert.equal(seed.status, 0, `seed failed: ${seed.stderr}`);

    const runSessionStart = (source, targetWs = workspace, targetDb = dbPath) => {
      const res = spawnSync(process.execPath, [HOOK_SCRIPT], {
        cwd: targetWs,
        input: JSON.stringify({
          hook_event_name: 'SessionStart',
          source,
          cwd: targetWs,
          session_id: `q42-${source}`
        }),
        encoding: 'utf8',
        timeout: 30000,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          HOME: tempHome,
          USERPROFILE: tempHome,
          SCOPEKEEP_DIR: join(tempHome, '.scopekeep'),
          SCOPEKEEP_DB: targetDb,
          SCOPEKEEP_WORKSPACE_ROOT: targetWs,
          SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
          SCOPEKEEP_HOOK_DISABLE_HTTP: '1'
        }
      });
      assert.equal(res.status, 0, `SessionStart (${source}) failed: ${res.stderr}`);
      return JSON.parse(res.stdout.trim());
    };

    // 1. Compact: injects decision, neutral urgency/intent, no spurious security CAUTION, accurate banner count
    const compactOut = runSessionStart('compact');
    const compactCtx = compactOut.hookSpecificOutput?.additionalContext || '';
    assert.equal(compactOut.hookSpecificOutput?.hookEventName, 'SessionStart');
    assert.match(compactCtx, /1 memory loaded/);
    assert.match(compactCtx, /ZEBRA-7731/);
    assert.doesNotMatch(compactCtx, /Urgency:\s*critical/i, 'compact must not tag non-security memories critical');
    assert.doesNotMatch(compactCtx, /Intent:\s*deployment/i, 'compact must not misclassify decisions as deployment');
    assert.doesNotMatch(compactCtx, /CAUTION:.*security/i, 'compact must not inject spurious security CAUTION');
    assert.doesNotMatch(compactCtx, /No relevant memories retrieved/i);

    // 2. Startup: also injects the stored decision, no contradictory banner, no security CAUTION
    const startupOut = runSessionStart('startup');
    const startupCtx = startupOut.hookSpecificOutput?.additionalContext || '';
    assert.equal(startupOut.hookSpecificOutput?.hookEventName, 'SessionStart');
    assert.match(startupCtx, /1 memory loaded/);
    assert.match(startupCtx, /ZEBRA-7731/, 'startup must inject the stored Decision memory');
    assert.doesNotMatch(startupCtx, /CAUTION:.*security/i);
    assert.doesNotMatch(startupCtx, /No relevant memories retrieved/i);

    // 3. Empty workspace: returns {} rather than a contradictory "0 memories loaded" banner
    const emptyOut = runSessionStart('startup', emptyWorkspace, emptyDbPath);
    assert.deepEqual(emptyOut, {}, 'empty workspace should return {} instead of empty memory banner');
  } finally {
    cleanupDir(tempHome);
    cleanupDir(workspace);
    cleanupDir(emptyWorkspace);
  }
});

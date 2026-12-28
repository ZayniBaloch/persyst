import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOOK_SCRIPT = join(REPO, 'hooks', 'persyst-hook.js');
const SETUP_SCRIPT = join(REPO, 'bin', 'setup.js');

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
    rmSync(tempHome, { recursive: true, force: true });
    rmSync(workspace, { recursive: true, force: true });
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
});

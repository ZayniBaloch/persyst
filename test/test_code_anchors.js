import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { evaluateMemoryStaleness, resolveCodeAnchors } from '../src/anchors.js';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

process.env.NODE_ENV = 'test';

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
    forceTimer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch (_) {} }, 1500);
    giveUp = setTimeout(finish, 4000);
    try { proc.stdin.end(); } catch (_) {}
    try { proc.kill('SIGTERM'); } catch (_) { finish(); }
  });
}

function baseEnv(workspaceDir, homeDir, extra = {}) {
  return {
    ...process.env,
    NODE_ENV: 'production',
    HOME: homeDir,
    USERPROFILE: homeDir,
    SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
    SCOPEKEEP_WORKSPACE_ROOT: workspaceDir,
    SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
    SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
    SCOPEKEEP_TOOL_PROFILE: 'full',
    ...extra
  };
}

function startMcpSession(workspaceDir, homeDir, extraEnv = {}) {
  const proc = spawn(process.execPath, [INDEX_JS], {
    cwd: workspaceDir,
    env: baseEnv(workspaceDir, homeDir, extraEnv),
    stdio: ['pipe', 'pipe', 'pipe']
  });
  let buf = '';
  let id = 0;
  let stderr = '';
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
  proc.stderr.on('data', (chunk) => { stderr += chunk; });

  const send = (method, params) => new Promise((resolve, reject) => {
    const reqId = ++id;
    const timer = setTimeout(() => {
      pending.delete(reqId);
      reject(new Error(`Timeout waiting for ${method}. stderr:\n${stderr}`));
    }, 30000);
    pending.set(reqId, (msg) => { clearTimeout(timer); resolve(msg); });
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: reqId, method, params })}\n`);
  });

  return {
    async init() {
      await send('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test-anchors', version: '1.0' } });
      proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    },
    async callTool(name, args = {}) {
      const res = await send('tools/call', { name, arguments: args });
      return JSON.parse(res.result?.content?.map(c => c.text).join('\n') || '{}');
    },
    close() { return stopChild(proc); }
  };
}

test('#40 anchors.js path guardrails: traversal, absolute, secret files, symlink escape, and >1MB skip', async () => {
  const { validateAnchorPath, isSecretOrSensitivePath, hashFileNormalized, MAX_ANCHOR_FILE_BYTES } = await import('../src/anchors.js');
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-anchor-unit-'));
  const ws = join(base, 'ws');
  const outside = join(base, 'outside');
  mkdirSync(join(ws, 'src'), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(ws, 'src', 'ok.js'), 'export const ok = 1;\n');
  writeFileSync(join(outside, 'secret.txt'), 'outside data');
  writeFileSync(join(ws, '.env'), 'API_KEY=should-never-be-read');
  writeFileSync(join(ws, 'big.bin'), Buffer.alloc(MAX_ANCHOR_FILE_BYTES + 10, 1));

  try {
    assert.equal(validateAnchorPath('src/ok.js', ws).valid, true);
    assert.equal(validateAnchorPath('./src/ok.js', ws).relPath, 'src/ok.js');
    assert.equal(validateAnchorPath('../outside/secret.txt', ws).reason, 'path_traversal_rejected');
    assert.equal(validateAnchorPath('src/../../outside/secret.txt', ws).reason, 'path_traversal_rejected');
    assert.equal(validateAnchorPath(join(outside, 'secret.txt'), ws).reason, 'absolute_path_rejected');
    assert.equal(validateAnchorPath('C:\\Windows\\system32\\drivers\\etc\\hosts', ws).reason, 'absolute_path_rejected');
    assert.equal(validateAnchorPath('\\\\server\\share\\file.txt', ws).reason, 'absolute_path_rejected');
    assert.equal(validateAnchorPath('.env', ws).reason, 'secret_file_rejected');
    assert.equal(validateAnchorPath('.git/config', ws).reason, 'secret_file_rejected');

    for (const p of ['.env', '.env.local', 'config/prod.env', 'certs/server.pem', 'keys/app.key', 'id_rsa', 'id_ed25519.pub', '.npmrc', 'credentials.json', 'app-secrets.yaml', '.git/HEAD']) {
      assert.equal(isSecretOrSensitivePath(p), true, `${p} must be treated as sensitive`);
    }
    for (const p of ['src/auth/session.ts', 'package.json', 'README.md', 'src/keyboard.js']) {
      assert.equal(isSecretOrSensitivePath(p), false, `${p} must be allowed`);
    }

    const big = validateAnchorPath('big.bin', ws);
    assert.equal(big.valid, true);
    assert.equal(big.isTooLarge, true);

    let symlinkCreated = false;
    try {
      symlinkSync(join(outside, 'secret.txt'), join(ws, 'src', 'escape.txt'));
      symlinkCreated = true;
    } catch (_) { /* symlinks may be disallowed on Windows CI */ }
    if (symlinkCreated) {
      assert.equal(validateAnchorPath('src/escape.txt', ws).reason, 'symlink_escape_rejected');
    }

    // CRLF and LF variants hash identically
    writeFileSync(join(ws, 'src', 'lf.txt'), 'a\nb\n');
    writeFileSync(join(ws, 'src', 'crlf.txt'), 'a\r\nb\r\n');
    assert.equal(hashFileNormalized(join(ws, 'src', 'lf.txt')), hashFileNormalized(join(ws, 'src', 'crlf.txt')));
  } finally {
    removeTempDir(base);
  }
});

test('#40 migration adds nullable code_anchors to a pre-upgrade project DB, preserves rows, and is idempotent', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-anchor-migrate-'));
  const dbPath = join(base, 'legacy.db');
  const ws = join(base, 'ws');
  mkdirSync(ws, { recursive: true });
  const dbUrl = pathToFileURL(join(REPO, 'src', 'database.js')).href;

  const compatUrl = pathToFileURL(join(REPO, 'src', 'sqlite-compat.js')).href;

  try {
    const seed = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { openSqliteConnection } from ${JSON.stringify(compatUrl)};
      const { connection: db } = openSqliteConnection(${JSON.stringify(dbPath)});
      db.exec("CREATE TABLE memories (id INTEGER PRIMARY KEY, content TEXT NOT NULL, importance_score REAL DEFAULT 1.0, created_at INTEGER DEFAULT (unixepoch()), last_accessed INTEGER DEFAULT (unixepoch()), access_count INTEGER DEFAULT 0)");
      db.prepare('INSERT INTO memories (content) VALUES (?)').run('Decision: LegacyRow7711 predates code anchors');
      db.close();
    `], { cwd: REPO, encoding: 'utf8', timeout: 15000 });
    assert.equal(seed.status, 0, seed.stderr);

    const openAndInspect = () => spawnSync(process.execPath, ['--input-type=module', '-e', `
      import db, { closeDatabase } from ${JSON.stringify(dbUrl)};
      const cols = db.prepare('PRAGMA table_info(memories)').all().map(c => c.name);
      const rows = db.prepare('SELECT content, code_anchors FROM memories').all();
      console.log(JSON.stringify({ hasCol: cols.includes('code_anchors'), rows }));
      closeDatabase();
    `], {
      cwd: ws,
      encoding: 'utf8',
      timeout: 15000,
      env: { ...process.env, NODE_ENV: 'production', SCOPEKEEP_DB: dbPath, SCOPEKEEP_WORKSPACE_ROOT: ws, SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1', HOME: base, USERPROFILE: base, SCOPEKEEP_DIR: join(base, '.scopekeep') }
    });

    for (let run = 0; run < 2; run++) {
      const res = openAndInspect();
      assert.equal(res.status, 0, `run ${run} failed: ${res.stderr}`);
      const out = JSON.parse(res.stdout.trim().split('\n').pop());
      assert.equal(out.hasCol, true, 'code_anchors column must exist after migration');
      assert.equal(out.rows.length, 1, 'legacy rows must be preserved');
      assert.equal(out.rows[0].content, 'Decision: LegacyRow7711 predates code anchors');
      assert.equal(out.rows[0].code_anchors, null, 'legacy rows have NULL anchors (never stale)');
    }
  } finally {
    removeTempDir(base);
  }
});

test('#40 migration adds nullable code_anchors to a pre-upgrade global DB, preserves rows, and is idempotent', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-anchor-global-migrate-'));
  const globalDir = join(base, 'global');
  const globalDbPath = join(globalDir, 'scopekeep-global.db');
  const ws = join(base, 'ws');
  mkdirSync(globalDir, { recursive: true });
  mkdirSync(ws, { recursive: true });
  const scopesUrl = pathToFileURL(join(REPO, 'src', 'scopes.js')).href;
  const compatUrl = pathToFileURL(join(REPO, 'src', 'sqlite-compat.js')).href;

  try {
    const seed = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { openSqliteConnection } from ${JSON.stringify(compatUrl)};
      const { connection: db } = openSqliteConnection(${JSON.stringify(globalDbPath)});
      db.exec("CREATE TABLE memories (id INTEGER PRIMARY KEY, content TEXT NOT NULL, summary TEXT DEFAULT NULL, importance_score REAL DEFAULT 1.0, created_at INTEGER DEFAULT (unixepoch()), last_accessed INTEGER DEFAULT (unixepoch()), access_count INTEGER DEFAULT 0, valid_from INTEGER DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)), valid_until INTEGER DEFAULT NULL, assertion_time INTEGER DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)), namespace TEXT DEFAULT 'shared', parent_id INTEGER DEFAULT NULL, hierarchy_level INTEGER DEFAULT 3, workspace_id TEXT NOT NULL DEFAULT 'global')");
      db.prepare('INSERT INTO memories (content, workspace_id) VALUES (?, ?)').run('Preference: LegacyGlobalRow9944 prefers compact output', 'global');
      db.close();
    `], { cwd: REPO, encoding: 'utf8', timeout: 15000 });
    assert.equal(seed.status, 0, seed.stderr);

    const openAndInspect = () => spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { getGlobalStore, closeGlobalStore } from ${JSON.stringify(scopesUrl)};
      const gs = getGlobalStore({ createIfMissing: false });
      const cols = gs.db.prepare('PRAGMA table_info(memories)').all().map(c => c.name);
      const rows = gs.db.prepare('SELECT content, code_anchors FROM memories').all();
      const migrated = gs.db.prepare("SELECT value FROM schema_meta WHERE key = 'code_anchors_migrated'").get();
      console.log(JSON.stringify({ hasCol: cols.includes('code_anchors'), rows, migrated: migrated?.value || null }));
      closeGlobalStore();
    `], {
      cwd: ws,
      encoding: 'utf8',
      timeout: 15000,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        SCOPEKEEP_DB: join(base, 'project.db'),
        SCOPEKEEP_GLOBAL_DB: globalDbPath,
        SCOPEKEEP_WORKSPACE_ROOT: ws,
        SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
        HOME: base,
        USERPROFILE: base,
        SCOPEKEEP_DIR: join(base, '.scopekeep')
      }
    });

    for (let run = 0; run < 2; run++) {
      const res = openAndInspect();
      assert.equal(res.status, 0, `run ${run} failed: ${res.stderr}`);
      const out = JSON.parse(res.stdout.trim().split('\n').pop());
      assert.equal(out.hasCol, true, 'code_anchors column must exist in global DB after migration');
      assert.equal(out.rows.length, 1, 'legacy global rows must be preserved');
      assert.equal(out.rows[0].content, 'Preference: LegacyGlobalRow9944 prefers compact output');
      assert.equal(out.rows[0].code_anchors, null, 'legacy global rows have NULL anchors');
      assert.equal(out.migrated, '1', 'migration marker recorded in schema_meta');
    }
  } finally {
    removeTempDir(base);
  }
});

test('#40 E2E: explicit + auto anchors, fresh/modified/deleted staleness, update carry-forward, guardrails, and compact hook prefix', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-anchor-e2e-'));
  const homeDir = join(base, 'home');
  const ws = join(base, 'ws');
  const outsideDir = join(base, 'outside');
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(join(ws, 'src'), { recursive: true });
  mkdirSync(outsideDir, { recursive: true });
  writeFileSync(join(ws, 'src', 'billing.js'), 'export const ROUNDING = "half-even";\n');
  writeFileSync(join(ws, 'src', 'retry.js'), 'export const MAX_RETRIES = 3;\n');
  writeFileSync(join(ws, '.env'), 'STRIPE_KEY=sk_live_should_never_be_read');
  writeFileSync(join(outsideDir, 'outside.txt'), 'not in repo');

  const sess = startMcpSession(ws, homeDir);
  try {
    await sess.init();

    // 1. Explicit anchors: valid path accepted; traversal, absolute, and secret paths rejected without blocking the write
    const added = await sess.callTool('add_memory', {
      content: 'Decision: BillingAnchor5521 invoices round half-even',
      anchors: ['src/billing.js', '../outside/outside.txt', join(outsideDir, 'outside.txt'), '.env']
    });
    assert.equal(added.success, true, JSON.stringify(added));
    assert.deepEqual(added.anchors, ['src/billing.js']);
    const reasons = (added.anchor_warnings || []).map(w => w.reason).sort();
    assert.deepEqual(reasons, ['absolute_path_rejected', 'path_traversal_rejected', 'secret_file_rejected']);

    // Non-git directory: git_sha is null, hash-only staleness
    const stored = await sess.callTool('get_memory', { ref: added.ref });
    const storedAnchors = JSON.parse(stored.code_anchors);
    assert.equal(storedAnchors.length, 1);
    assert.equal(storedAnchors[0].path, 'src/billing.js');
    assert.match(storedAnchors[0].content_hash, /^[0-9a-f]{64}$/);
    assert.equal(storedAnchors[0].git_sha, null);
    assert.equal(stored.stale, undefined, 'fresh anchor must not be marked stale');
    assert.doesNotMatch(JSON.stringify(stored), /sk_live/, 'secret file contents must never be read or returned');

    // 2. Auto-detection for technical memories referencing an existing repo file
    const auto = await sess.callTool('add_memory', {
      content: 'Rule: RetryAnchor8812 keep backoff limits in `src/retry.js` and docs in `docs/missing.md`'
    });
    assert.deepEqual(auto.anchors, ['src/retry.js'], 'auto-detect only anchors existing in-repo files');

    // Non-technical memory is not auto-anchored
    const note = await sess.callTool('add_memory', { content: 'Note: NoteAnchor3301 mentioned src/retry.js in passing' });
    assert.equal(note.anchors, undefined);

    // 3. Fresh search: no stale flag
    const freshSearch = await sess.callTool('search_memories', { query: 'BillingAnchor5521 invoices', limit: 5 });
    const freshHit = freshSearch.results.find(r => r.ref === added.ref);
    assert.ok(freshHit, JSON.stringify(freshSearch));
    assert.equal(freshHit.stale, undefined);

    // 4. Modify anchored file -> stale file_modified across recall tools
    writeFileSync(join(ws, 'src', 'billing.js'), 'export const ROUNDING = "half-up";\n');
    const modSearch = await sess.callTool('search_memories', { query: 'BillingAnchor5521 invoices', limit: 5 });
    const modHit = modSearch.results.find(r => r.ref === added.ref);
    assert.equal(modHit.stale, true);
    assert.equal(modHit.stale_reason, 'file_modified');
    assert.deepEqual(modHit.stale_paths, ['src/billing.js']);

    const modGet = await sess.callTool('get_memory', { ref: added.ref });
    assert.equal(modGet.stale, true);
    assert.equal(modGet.stale_reason, 'file_modified');

    const modRecent = await sess.callTool('get_recent_memories', { limit: 10 });
    assert.equal(modRecent.memories.find(m => m.ref === added.ref)?.stale, true);

    const ctx = await sess.callTool('get_optimized_context', { query: 'BillingAnchor5521 invoices round', max_tokens: 1500 });
    assert.match(ctx.context, /\[stale — verify against src\/billing\.js\]/);

    // 5. update_memory without anchors carries old anchors forward unchanged (staleness not silently hidden)
    const upd = await sess.callTool('update_memory', { ref: added.ref, content: 'Decision: BillingAnchor5521 invoices round half-even (confirmed)' });
    assert.equal(upd.success, true);
    const updGet = await sess.callTool('get_memory', { ref: upd.ref });
    assert.equal(updGet.stale, true, 'carried-forward anchors must keep reporting staleness');
    assert.equal(JSON.parse(updGet.code_anchors)[0].content_hash, storedAnchors[0].content_hash);

    // update_memory with explicit anchors re-anchors against current file
    const reanchor = await sess.callTool('update_memory', { ref: upd.ref, content: 'Decision: BillingAnchor5521 invoices round half-up', anchors: ['src/billing.js'] });
    assert.deepEqual(reanchor.anchors, ['src/billing.js']);
    const reanchorGet = await sess.callTool('get_memory', { ref: reanchor.ref });
    assert.equal(reanchorGet.stale, undefined, 're-anchored memory is fresh');

    // 6. Delete anchored file -> stale file_deleted
    unlinkSync(join(ws, 'src', 'retry.js'));
    const delGet = await sess.callTool('get_memory', { ref: auto.ref });
    assert.equal(delGet.stale, true);
    assert.equal(delGet.stale_reason, 'file_deleted');
    assert.deepEqual(delGet.stale_paths, ['src/retry.js']);
  } finally {
    await sess.close();
  }

  // 7. SessionStart (source: compact) injection prefixes stale memories
  try {
    const hookRun = spawnSync(process.execPath, [HOOK_JS], {
      cwd: ws,
      input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'compact', cwd: ws, session_id: 'anchor-compact' }),
      encoding: 'utf8',
      timeout: 30000,
      env: { ...baseEnv(ws, homeDir), SCOPEKEEP_HOOK_DISABLE_HTTP: '1' }
    });
    assert.equal(hookRun.status, 0, hookRun.stderr);
    const out = JSON.parse(hookRun.stdout.trim());
    const injected = out.hookSpecificOutput?.additionalContext || '';
    assert.match(injected, /\[stale — verify against src\/retry\.js\]/, `compact injection must flag stale memory:\n${injected}`);
  } finally {
    removeTempDir(base);
  }
});

test('#40 git repo anchors record HEAD sha; sealed mode anchoring never creates the global DB', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-anchor-git-'));
  const homeDir = join(base, 'home');
  const ws = join(base, 'ws');
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(join(ws, 'src'), { recursive: true });
  writeFileSync(join(ws, 'src', 'auth.js'), 'export const SESSION_TTL = 3600;\n');

  const git = (...args) => spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd: ws, encoding: 'utf8' });
  const gitAvailable = git('init', '-q').status === 0;
  if (gitAvailable) {
    git('add', '.');
    git('commit', '-q', '-m', 'init');
  }

  const sess = startMcpSession(ws, homeDir, { SCOPEKEEP_SEALED: '1' });
  try {
    await sess.init();
    const added = await sess.callTool('add_memory', {
      content: 'Config: SealedAnchor6610 session TTL lives in src/auth.js',
      anchors: ['src/auth.js']
    });
    assert.equal(added.success, true);
    assert.equal(added.mode, 'sealed');
    assert.deepEqual(added.anchors, ['src/auth.js']);
    const got = await sess.callTool('get_memory', { ref: added.ref });
    const anchors = JSON.parse(got.code_anchors);
    if (gitAvailable) {
      assert.match(anchors[0].git_sha || '', /^[0-9a-f]{40}$/, 'git repo anchors must record HEAD sha');
    }
    assert.equal(existsSync(join(homeDir, '.scopekeep', 'global', 'scopekeep-global.db')), false, 'sealed anchoring must not create global DB');
    assert.equal(existsSync(join(homeDir, '.scopekeep', 'global', 'scopekeep.key')), false);
    assert.doesNotMatch(readFileSync(join(ws, 'src', 'auth.js'), 'utf8'), /scopekeep/);
  } finally {
    await sess.close();
    removeTempDir(base);
  }
});

test('#54 anchored file swapped for escaping symlink or secret is stale and unread', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-anchor-symlink-'));
  const homeDir = join(base, 'home');
  const ws = join(base, 'ws');
  const outsideDir = join(base, 'outside');
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(join(ws, 'src'), { recursive: true });
  mkdirSync(outsideDir, { recursive: true });
  writeFileSync(join(ws, 'src', 'a.js'), 'export const VALUE = 1;\n');
  writeFileSync(join(ws, 'src', 'b.js'), 'export const VALUE = 2;\n');
  const outsideSecret = 'OUTSIDE_SECRET_TOKEN_should_never_be_read_54';
  const envSecret = 'ENV_SECRET_TOKEN_should_never_be_read_54';
  writeFileSync(join(outsideDir, 'x.js'), `${outsideSecret}\n`);
  writeFileSync(join(ws, '.env'), `${envSecret}\n`);

  const { anchors } = resolveCodeAnchors({
    explicitAnchors: ['src/a.js'],
    projectRoot: ws
  });
  assert.equal(anchors.length, 1);

  try {
    unlinkSync(join(ws, 'src', 'a.js'));
    symlinkSync(join(outsideDir, 'x.js'), join(ws, 'src', 'a.js'));
  } catch (err) {
    removeTempDir(base);
    if (process.platform === 'win32') return;
    throw err;
  }

  const escaped = evaluateMemoryStaleness({ code_anchors: JSON.stringify(anchors) }, ws, new Map());
  assert.equal(escaped?.stale, true);
  assert.equal(escaped?.stale_reason, 'anchor_unverifiable');
  assert.deepEqual(escaped?.stale_paths, ['src/a.js']);
  assert.doesNotMatch(JSON.stringify(escaped), new RegExp(outsideSecret));

  const missingRoot = evaluateMemoryStaleness(
    { code_anchors: JSON.stringify(anchors) },
    join(base, 'does-not-exist'),
    new Map()
  );
  assert.equal(missingRoot, null, 'workspace_root_missing must not flag stale');

  const { anchors: secretAnchors } = resolveCodeAnchors({
    explicitAnchors: ['src/b.js'],
    projectRoot: ws
  });
  unlinkSync(join(ws, 'src', 'b.js'));
  symlinkSync(join(ws, '.env'), join(ws, 'src', 'b.js'));
  const secretSwap = evaluateMemoryStaleness({ code_anchors: JSON.stringify(secretAnchors) }, ws, new Map());
  assert.equal(secretSwap?.stale, true);
  assert.equal(secretSwap?.stale_reason, 'anchor_unverifiable');
  assert.deepEqual(secretSwap?.stale_paths, ['src/b.js']);
  assert.doesNotMatch(JSON.stringify(secretSwap), new RegExp(envSecret));

  // Recreate a regular file, store through MCP, then swap and recall + compact hook.
  try { unlinkSync(join(ws, 'src', 'a.js')); } catch (_) {}
  writeFileSync(join(ws, 'src', 'a.js'), 'export const VALUE = 1;\n');
  const sess2 = startMcpSession(ws, homeDir);
  try {
    await sess2.init();
    const added = await sess2.callTool('add_memory', {
      content: 'Decision: AnchorSymlink7721 keep src/a.js verified',
      anchors: ['src/a.js']
    });
    assert.equal(added.success, true, JSON.stringify(added));
    unlinkSync(join(ws, 'src', 'a.js'));
    symlinkSync(join(outsideDir, 'x.js'), join(ws, 'src', 'a.js'));
    const got = await sess2.callTool('get_memory', { ref: added.ref });
    assert.equal(got.stale, true);
    assert.equal(got.stale_reason, 'anchor_unverifiable');
    assert.deepEqual(got.stale_paths, ['src/a.js']);
    assert.doesNotMatch(JSON.stringify(got), new RegExp(outsideSecret));
  } finally {
    await sess2.close();
  }

  const hookRun = spawnSync(process.execPath, [HOOK_JS], {
    cwd: ws,
    input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'compact', cwd: ws, session_id: 'anchor-symlink' }),
    encoding: 'utf8',
    timeout: 30000,
    env: { ...baseEnv(ws, homeDir), SCOPEKEEP_HOOK_DISABLE_HTTP: '1' }
  });
  try {
    assert.equal(hookRun.status, 0, hookRun.stderr);
    const out = JSON.parse(hookRun.stdout.trim());
    const injected = out.hookSpecificOutput?.additionalContext || '';
    assert.match(injected, /\[stale — verify against src\/a\.js\]/, `compact injection must flag unverifiable anchor:\n${injected}`);
    assert.doesNotMatch(injected, new RegExp(outsideSecret));
  } finally {
    removeTempDir(base);
  }
});

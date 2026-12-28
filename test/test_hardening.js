import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_JS = join(REPO, 'index.js');
const HOOK_JS = join(REPO, 'hooks', 'persyst-hook.js');
const NATIVE_ADDON = join(REPO, 'node_modules', 'better-sqlite3-multiple-ciphers', 'build', 'Release', 'better_sqlite3.node');

function runCli(args, { cwd = REPO, env = {}, timeout = 20000 } = {}) {
  return spawnSync(process.execPath, [INDEX_JS, ...args], {
    cwd,
    encoding: 'utf8',
    timeout,
    env: { ...process.env, ...env }
  });
}

function runHook(stdinText, env = {}) {
  return spawnSync(process.execPath, [HOOK_JS], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 8000,
    input: stdinText,
    env: { ...process.env, SCOPEKEEP_HOOK_DISABLE_HTTP: '1', ...env }
  });
}

test('lazy database import does not open SQLite or create a workspace DB', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'scopekeep-lazy-'));
  const dbUrl = pathToFileURL(join(REPO, 'src', 'database.js')).href;
  try {
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', `import { isDatabaseOpen, ACTIVE_DATABASE_PATH, closeDatabase } from ${JSON.stringify(dbUrl)}; console.log(JSON.stringify({ open: isDatabaseOpen(), path: ACTIVE_DATABASE_PATH })); closeDatabase();`],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_ENV: 'production',
          SCOPEKEEP_DIR: tmp,
          SCOPEKEEP_WORKSPACE_ROOT: tmp,
          SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
        }
      }
    );
    assert.equal(result.status, 0, result.stderr);
    const payload = JSON.parse(result.stdout.trim());
    assert.equal(payload.open, false);
    assert.equal(existsSync(payload.path), false, 'workspace database file must not be created on import');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('CLI --help, --version, and init --help do not require a working native SQLite open', () => {
  const help = runCli(['--help'], { env: { NODE_ENV: 'production' } });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /Usage:/);

  const version = runCli(['--version'], { env: { NODE_ENV: 'production' } });
  assert.equal(version.status, 0, version.stderr);

  const tmp = mkdtempSync(join(tmpdir(), 'scopekeep-init-help-'));
  try {
    const initHelp = runCli(['init', '--help'], {
      cwd: tmp,
      env: {
        NODE_ENV: 'production',
        SCOPEKEEP_DIR: join(tmp, 'sk'),
        SCOPEKEEP_WORKSPACE_ROOT: tmp
      }
    });
    assert.equal(initHelp.status, 0, initHelp.stderr);
    const dbFiles = existsSync(join(tmp, 'sk'))
      ? readdirSync(join(tmp, 'sk'), { recursive: true }).filter(name => String(name).endsWith('.db'))
      : [];
    assert.deepEqual(dbFiles, []);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('production workspace paths containing "test" still use a real on-disk database', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'scopekeep-prod-'));
  const workspace = join(tmp, 'my-test-app');
  mkdirSync(workspace, { recursive: true });
  const dbUrl = pathToFileURL(join(REPO, 'src', 'database.js')).href;
  try {
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', `import { ACTIVE_DATABASE_PATH, insertMemory, closeDatabase } from ${JSON.stringify(dbUrl)}; insertMemory('workspace path should persist'); console.log(ACTIVE_DATABASE_PATH); closeDatabase();`],
      {
        encoding: 'utf8',
        cwd: workspace,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          SCOPEKEEP_DIR: join(tmp, 'sk'),
          SCOPEKEEP_WORKSPACE_ROOT: workspace,
          SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
        }
      }
    );
    assert.equal(result.status, 0, result.stderr);
    const dbPath = result.stdout.trim().split('\n').pop();
    assert.notEqual(dbPath, ':memory:');
    assert.equal(existsSync(dbPath), true);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('FTS query preparation handles empty, punctuation, operators, and long input', async () => {
  const { prepareFtsQuery, searchKeyword, insertMemory, closeDatabase } = await import('../src/database.js');
  try {
    assert.equal(prepareFtsQuery(''), '');
    assert.equal(prepareFtsQuery('   '), '');
    assert.equal(prepareFtsQuery(null), '');
    assert.equal(prepareFtsQuery(undefined), '');
    assert.match(prepareFtsQuery('foo "bar:baz" AND zap-qux'), /"foo"/);
    assert.doesNotMatch(prepareFtsQuery('foo "bar:baz" AND zap-qux'), /:/);
    const longQuery = `${'alpha '.repeat(400)}omega`;
    assert.ok(prepareFtsQuery(longQuery).length < 2000);

    insertMemory('ScopeKeep stores React dashboard notes for operators');
    assert.deepEqual(searchKeyword('', 5), []);
    assert.deepEqual(searchKeyword('   ', 5), []);
    assert.doesNotThrow(() => searchKeyword('React: "dashboard" AND notes-operators', 5));
    assert.doesNotThrow(() => searchKeyword('OR NOT ( ) * : ^', 5));
    assert.ok(Array.isArray(searchKeyword(longQuery, 5)));
  } finally {
    // Leave the in-process test database open for later cases in this file.
  }
});

test('searchHybrid and getOptimizedContext tolerate null queries', async () => {
  const { searchHybrid, getOptimizedContext } = await import('../src/search.js');
  const { closeDatabase } = await import('../src/database.js');
  try {
    const hybrid = await searchHybrid(null, 3);
    assert.ok(Array.isArray(hybrid));
    const context = await getOptimizedContext(null, 200);
    assert.ok(context && typeof context === 'object');
  } finally {
    closeDatabase();
  }
});

test('hook returns empty JSON for empty, malformed, and unknown stdin payloads', () => {
  const empty = runHook('');
  assert.equal(empty.status, 0, empty.stderr);
  assert.deepEqual(JSON.parse(empty.stdout.trim()), {});

  const malformed = runHook('{not-json');
  assert.equal(malformed.status, 0, malformed.stderr);
  assert.deepEqual(JSON.parse(malformed.stdout.trim()), {});

  const unknown = runHook(JSON.stringify({ hook_event_name: 'SomethingElse' }));
  assert.equal(unknown.status, 0, unknown.stderr);
  assert.deepEqual(JSON.parse(unknown.stdout.trim()), {});
});

test('sealed mode status does not create a global database', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'scopekeep-sealed-status-'));
  try {
    const result = runCli(['status'], {
      cwd: tmp,
      env: {
        NODE_ENV: 'production',
        SCOPEKEEP_DIR: join(tmp, 'sk'),
        SCOPEKEEP_WORKSPACE_ROOT: tmp,
        SCOPEKEEP_SEALED: '1',
        SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
      }
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /sealed/i);
    assert.equal(existsSync(join(tmp, 'sk', 'global', 'scopekeep-global.db')), false);
    assert.equal(existsSync(join(tmp, 'sk', 'global', 'scopekeep.key')), false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('encrypted database ABI failure is reported cleanly by doctor, while init --minimal still runs', { timeout: 30000 }, () => {
  if (!existsSync(NATIVE_ADDON)) {
    return;
  }
  const nativeLoads = spawnSync(process.execPath, ['-e', 'const D=require("better-sqlite3-multiple-ciphers"); const db=new D(":memory:"); db.close();'], {
    cwd: REPO,
    encoding: 'utf8'
  });
  if (nativeLoads.status !== 0) {
    // Current Node.js already cannot load the installed native addon.
    return;
  }

  const tmp = mkdtempSync(join(tmpdir(), 'scopekeep-abi-'));
  const backup = `${NATIVE_ADDON}.hardening-bak`;
  try {
    const created = runCli(['status'], {
      cwd: tmp,
      env: {
        NODE_ENV: 'production',
        SCOPEKEEP_DIR: join(tmp, 'sk'),
        SCOPEKEEP_WORKSPACE_ROOT: tmp
      }
    });
    assert.equal(created.status, 0, created.stderr);

    renameSync(NATIVE_ADDON, backup);

    const doctor = runCli(['doctor'], {
      cwd: tmp,
      env: {
        NODE_ENV: 'production',
        SCOPEKEEP_DIR: join(tmp, 'sk'),
        SCOPEKEEP_WORKSPACE_ROOT: tmp
      }
    });
    assert.notEqual(doctor.status, 0);
    const doctorText = `${doctor.stdout}\n${doctor.stderr}`;
    assert.match(doctorText, /Native SQLite|SQLCipher|NODE_MODULE_VERSION|rebuild better-sqlite3-multiple-ciphers/i);
    assert.doesNotMatch(doctorText, /rm -rf ~\/\.npm\/_npx/);
    assert.doesNotMatch(doctor.stderr, /at formatNativeAddonError/);

    const init = runCli(['init', '--mcp=vscode', '--minimal', '--dry-run'], {
      cwd: tmp,
      env: {
        NODE_ENV: 'production',
        SCOPEKEEP_DIR: join(tmp, 'sk'),
        SCOPEKEEP_WORKSPACE_ROOT: tmp
      }
    });
    assert.equal(init.status, 0, `${init.stdout}\n${init.stderr}`);
    assert.match(init.stdout, /dry-run/);
  } finally {
    if (existsSync(backup)) renameSync(backup, NATIVE_ADDON);
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('SCOPEKEEP_SEALED=0 overrides PERSYST_SEALED=1', async () => {
  const { resolveWorkspaceMode } = await import('../src/scopes.js');
  const mode = resolveWorkspaceMode({
    env: { SCOPEKEEP_SEALED: '0', PERSYST_SEALED: '1' }
  });
  assert.equal(mode.sealed, false);
  assert.equal(mode.env_var, 'SCOPEKEEP_SEALED');
});

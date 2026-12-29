import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import {
  isEncryptedSqliteFile,
  isPlaintextSqlite,
  openSqliteConnection,
  probeSqliteDriver
} from '../src/sqlite-compat.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '..');
const INDEX_JS = join(REPO, 'index.js');
const FIXTURE_DB = join(REPO, 'test', 'fixtures', 'legacy_native_wal_vec0.db');
const FIXTURE_KEY_MATERIAL = 'scopekeep-wasm-upgrade-fixture-key-00000000000000000000000000000000';
const TEMP_RM_OPTS = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };

test('#84 default driver is sqlite-wasm-cipher with zero stdout pollution during init', () => {
  const probe = probeSqliteDriver();
  assert.equal(probe.ok, true, probe.error?.message || '');
  assert.equal(probe.driver, 'sqlite-wasm-cipher');
  assert.equal(probe.abiIndependent, true);

  const compatUrl = pathToFileURL(join(REPO, 'src', 'sqlite-compat.js')).href;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { openSqliteConnection } from ${JSON.stringify(compatUrl)};
    const { connection, driver } = openSqliteConnection(':memory:');
    if (driver !== 'sqlite-wasm-cipher') process.exit(2);
    connection.exec('CREATE TABLE t (x INT); INSERT INTO t VALUES (7);');
    if (connection.prepare('SELECT x FROM t').pluck().get() !== 7) process.exit(3);
    connection.close();
  `], { cwd: REPO, encoding: 'utf8', timeout: 20000 });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, '', `WASM init must emit zero stdout bytes, got: ${JSON.stringify(res.stdout)}`);
});

test('#84 upgrades real encrypted native better-sqlite3-multiple-ciphers WAL + vec0 DB cleanly', () => {
  assert.equal(existsSync(FIXTURE_DB), true, `Missing fixture: ${FIXTURE_DB}`);
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-wasm-upgrade-'));
  const dbPath = join(base, 'legacy_native_wal_vec0.db');
  const ws = join(base, 'ws');
  mkdirSync(ws, { recursive: true });
  copyFileSync(FIXTURE_DB, dbPath);

  assert.equal(isEncryptedSqliteFile(dbPath), true, 'fixture DB must be encrypted on disk');
  assert.equal(isPlaintextSqlite(dbPath), false, 'fixture DB must not be plaintext');

  const dbUrl = pathToFileURL(join(REPO, 'src', 'database.js')).href;
  const searchUrl = pathToFileURL(join(REPO, 'src', 'search.js')).href;
  const embUrl = pathToFileURL(join(REPO, 'src', 'embeddings.js')).href;

  try {
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import db, {
        ACTIVE_SQLITE_DRIVER,
        DATABASE_ENCRYPTION_STATUS,
        VECTOR_BACKEND,
        closeDatabase,
        insertMemory,
        insertVector,
        searchKeyword,
        searchVector
      } from ${JSON.stringify(dbUrl)};
      import { generateEmbedding } from ${JSON.stringify(embUrl)};

      const existing = db.prepare('SELECT id, content FROM memories WHERE valid_until IS NULL ORDER BY id').all();
      assert.equal(ACTIVE_SQLITE_DRIVER, 'sqlite-wasm-cipher');
      assert.equal(VECTOR_BACKEND, 'js-blob');
      assert.equal(DATABASE_ENCRYPTION_STATUS.enabled, true);
      assert.equal(db.pragma('journal_mode', { simple: true }), 'delete');
      assert.equal(existing.length, 2, 'must preserve both pre-upgrade native rows');
      assert.match(existing.map(m => m.content).join('\\n'), /Legacy encrypted native SQLCipher WAL/);

      // FTS5 search against migrated native rows
      const ftsHits = searchKeyword('SQLCipher WAL', 5);
      assert.ok(ftsHits.length >= 1, 'FTS5 search must find migrated native row');

      // Insert a new memory + 384-dim vector and verify js-blob vector search
      const newId = insertMemory('Decision: Upgraded to ABI-independent WASM SQLite3MultipleCiphers', 1.0, null, 'shared');
      const vec = await generateEmbedding('Decision: Upgraded to ABI-independent WASM SQLite3MultipleCiphers');
      insertVector(newId, vec);
      const vecHits = searchVector(vec, 5);
      assert.ok(vecHits.some(h => h.rowid === newId), 'vector search must retrieve newly inserted row');
      assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
      closeDatabase();
      console.log(JSON.stringify({ ok: true, count: existing.length + 1, driver: ACTIVE_SQLITE_DRIVER, vec: VECTOR_BACKEND }));
    `], {
      cwd: ws,
      encoding: 'utf8',
      timeout: 30000,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOME: base,
        USERPROFILE: base,
        SCOPEKEEP_DIR: join(base, '.scopekeep'),
        SCOPEKEEP_DB: dbPath,
        SCOPEKEEP_DB_KEY: FIXTURE_KEY_MATERIAL,
        SCOPEKEEP_WORKSPACE_ROOT: ws,
        SCOPEKEEP_WORKSPACE_ID: 'ws_fixture_84',
        SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1'
      }
    });
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
    const out = JSON.parse(res.stdout.trim().split(/\r?\n/).pop());
    assert.equal(out.ok, true);
    assert.equal(out.count, 3);
    assert.equal(out.driver, 'sqlite-wasm-cipher');
    assert.equal(out.vec, 'js-blob');
    assert.equal(isEncryptedSqliteFile(dbPath), true, 'upgraded DB must remain encrypted on disk');
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#84 encrypted DB opens, writes, and reads cleanly in paths containing spaces', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep spaces #84 '));
  const spacedDir = join(base, 'User Name', 'My ScopeKeep Repo');
  const dbPath = join(spacedDir, 'scopekeep db.sqlite');
  mkdirSync(spacedDir, { recursive: true });
  const keyHex = createHash('sha256').update('spaces-path-test-key-1234567890').digest('hex');

  try {
    const { connection: db1, driver } = openSqliteConnection(dbPath);
    assert.equal(driver, 'sqlite-wasm-cipher');
    db1.pragma(`key='${keyHex}'`);
    db1.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)');
    db1.prepare('INSERT INTO notes (body) VALUES (?)').run('Stored inside spaced path');
    db1.close();

    assert.equal(isEncryptedSqliteFile(dbPath), true);

    const { connection: db2 } = openSqliteConnection(dbPath);
    db2.pragma(`key='${keyHex}'`);
    assert.equal(db2.prepare('SELECT body FROM notes').pluck().get(), 'Stored inside spaced path');
    db2.close();
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#84 two concurrent processes write safely to the same encrypted DB without corruption or SQLITE_BUSY', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-wasm-conc-'));
  const dbPath = join(base, 'concurrent.db');
  const keyHex = createHash('sha256').update('concurrent-wasm-key-1234567890').digest('hex');
  const compatUrl = pathToFileURL(join(REPO, 'src', 'sqlite-compat.js')).href;

  try {
    const { connection: initDb } = openSqliteConnection(dbPath);
    initDb.pragma(`key='${keyHex}'`);
    initDb.pragma('journal_mode = DELETE');
    initDb.exec('CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, worker TEXT NOT NULL, seq INTEGER NOT NULL)');
    initDb.close();

    const workerScript = `
      import { openSqliteConnection } from ${JSON.stringify(compatUrl)};
      const [dbFile, key, name] = process.argv.slice(1);
      const { connection: db } = openSqliteConnection(dbFile);
      db.pragma("key='" + key + "'");
      db.pragma('busy_timeout = 10000');
      const ins = db.prepare('INSERT INTO events (worker, seq) VALUES (?, ?)');
      const cnt = db.prepare('SELECT COUNT(*) FROM events').pluck();
      for (let i = 0; i < 20; i++) {
        ins.run(name, i);
        cnt.get();
      }
      db.close();
    `;

    const runWorker = (name) => new Promise((resolveWorker, rejectWorker) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', workerScript, dbPath, keyHex, name], {
        cwd: REPO,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      let out = '';
      let err = '';
      child.stdout.on('data', d => { out += d.toString('utf8'); });
      child.stderr.on('data', d => { err += d.toString('utf8'); });
      child.on('exit', code => {
        if (code !== 0) rejectWorker(new Error(`worker ${name} exited ${code}: ${err}`));
        else if (out.length > 0) rejectWorker(new Error(`worker ${name} emitted stdout: ${out}`));
        else resolveWorker();
      });
    });

    await Promise.all([runWorker('editor-A'), runWorker('editor-B')]);

    const { connection: checkDb } = openSqliteConnection(dbPath);
    checkDb.pragma(`key='${keyHex}'`);
    assert.equal(checkDb.pragma('integrity_check', { simple: true }), 'ok');
    assert.equal(checkDb.prepare('SELECT COUNT(*) FROM events').pluck().get(), 40);
    assert.equal(checkDb.prepare("SELECT COUNT(*) FROM events WHERE worker = 'editor-A'").pluck().get(), 20);
    assert.equal(checkDb.prepare("SELECT COUNT(*) FROM events WHERE worker = 'editor-B'").pluck().get(), 20);
    checkDb.close();
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#84 doctor --json reports sqlite-wasm-cipher and js-blob cleanly', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-wasm-doctor-'));
  const home = join(base, 'home');
  const ws = join(base, 'ws');
  mkdirSync(home, { recursive: true });
  mkdirSync(ws, { recursive: true });

  try {
    const res = spawnSync(process.execPath, [INDEX_JS, 'doctor', '--json'], {
      cwd: ws,
      encoding: 'utf8',
      timeout: 30000,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOME: home,
        USERPROFILE: home,
        SCOPEKEEP_DIR: join(home, '.scopekeep'),
        SCOPEKEEP_WORKSPACE_ROOT: ws,
        SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1'
      }
    });
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
    const payload = JSON.parse(res.stdout);
    assert.equal(payload.ok, true);
    assert.equal(payload.sqlite_driver, 'sqlite-wasm-cipher');
    assert.equal(payload.vector_backend, 'js-blob');
    const driverCheck = payload.checks.find(c => c.label === 'SQLite driver');
    assert.equal(driverCheck?.state, 'PASS', JSON.stringify(driverCheck));
    assert.match(driverCheck?.detail || '', /sqlite-wasm-cipher \(WASM, ABI-independent/);
    const vecCheck = payload.checks.find(c => c.label === 'Vector backend');
    assert.equal(vecCheck?.state, 'PASS', JSON.stringify(vecCheck));
    assert.match(vecCheck?.detail || '', /js-blob/);
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

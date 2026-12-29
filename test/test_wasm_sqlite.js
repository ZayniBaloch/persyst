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

      // Must preserve both pre-upgrade vec0 embeddings bit-for-bit (zero vector loss!)
      const preservedCount = Number(db.prepare('SELECT COUNT(*) AS c FROM memories_vec').get().c);
      assert.equal(preservedCount, 2, 'must preserve both pre-upgrade vec0 embeddings during migration');
      const emb1 = new Float32Array(384); emb1[0] = 1.0; emb1[1] = 0.25;
      const emb2 = new Float32Array(384); emb2[0] = 0.1; emb2[1] = 0.95;
      const hit1 = searchVector(emb1, 1);
      const hit2 = searchVector(emb2, 1);
      assert.equal(hit1[0]?.rowid, 1, 'preserved vec0 embedding #1 must match rowid 1');
      assert.ok(hit1[0].distance < 1e-4, 'expected near-zero distance for preserved vec #1, got ' + hit1[0].distance);
      assert.equal(hit2[0]?.rowid, 2, 'preserved vec0 embedding #2 must match rowid 2');
      assert.ok(hit2[0].distance < 1e-4, 'expected near-zero distance for preserved vec #2, got ' + hit2[0].distance);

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

test('#84 regression: upgraded legacy vec0 DB preserves embeddings for Stripe -> Paddle contradiction supersession and doctor warns on missing vectors', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-wasm-vec0-reversal-'));
  const home = join(base, 'home');
  const ws = join(base, 'ws');
  const dbPath = join(base, 'legacy_reversal.db');
  mkdirSync(home, { recursive: true });
  mkdirSync(ws, { recursive: true });
  copyFileSync(FIXTURE_DB, dbPath);

  const dbUrl = pathToFileURL(join(REPO, 'src', 'database.js')).href;
  const embUrl = pathToFileURL(join(REPO, 'src', 'embeddings.js')).href;
  const toolsUrl = pathToFileURL(join(REPO, 'src', 'tools.js')).href;
  const compatUrl = pathToFileURL(join(REPO, 'src', 'sqlite-compat.js')).href;

  try {
    // 1. Replace row 1 in the legacy encrypted fixture with a Stripe decision and its real
    //    embedding written directly into the vec0 shadow table chunk (before WASM migration runs!).
    const seed = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { createHash } from 'node:crypto';
      import { openSqliteConnection } from ${JSON.stringify(compatUrl)};
      import { generateEmbedding } from ${JSON.stringify(embUrl)};
      const keyHex = createHash('sha256').update(${JSON.stringify(FIXTURE_KEY_MATERIAL)}).digest('hex');
      const stripeText = 'Decision: Use Stripe Checkout for all one-time payments in billing';
      const stripeVec = await generateEmbedding(stripeText);
      const { connection: raw } = openSqliteConnection(${JSON.stringify(dbPath)});
      raw.pragma("key='" + keyHex + "'");
      raw.prepare('UPDATE memories SET content = ? WHERE id = 1').run(stripeText);
      raw.prepare("INSERT INTO memories_fts(memories_fts) VALUES ('rebuild')").run();
      const chunkRow = raw.prepare('SELECT rowid, vectors FROM memories_vec_vector_chunks00 WHERE rowid = 1').get();
      const chunkBuf = Buffer.from(chunkRow.vectors);
      Buffer.from(stripeVec.buffer, stripeVec.byteOffset, stripeVec.byteLength).copy(chunkBuf, 0);
      raw.prepare('UPDATE memories_vec_vector_chunks00 SET vectors = ? WHERE rowid = 1').run(chunkBuf);
      raw.close();
    `], {
      cwd: REPO,
      encoding: 'utf8',
      timeout: 30000,
      env: { ...process.env, SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1' }
    });
    assert.equal(seed.status, 0, `${seed.stdout}\n${seed.stderr}`);

    // 2. Open under WASM, verify Stripe embedding survived migration, then add Paddle reversal.
    const verify = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import db, { closeDatabase } from ${JSON.stringify(dbUrl)};
      import { addMemoryInternal } from ${JSON.stringify(toolsUrl)};

      const vecCountBefore = Number(db.prepare('SELECT COUNT(*) AS c FROM memories_vec').get().c);
      assert.equal(vecCountBefore, 2, 'migrated legacy vec0 DB must retain both embeddings immediately');

      const parsed = await addMemoryInternal({
        content: 'Decision: Use Paddle instead of Stripe Checkout for all one-time payments in billing',
        importance: 1.0,
        auto_supersede: true,
        scope: 'project'
      });
      assert.ok((parsed.contradictions_detected?.length || 0) >= 1, 'must detect Stripe -> Paddle contradiction on upgraded DB: ' + JSON.stringify(parsed));
      const stripeRow = db.prepare('SELECT valid_until FROM memories WHERE id = 1').get();
      assert.notEqual(stripeRow.valid_until, null, 'old Stripe decision must be auto-superseded after Paddle reversal');

      // Also insert a memory without a vector so doctor verifies missing-vector warning.
      db.prepare("INSERT INTO memories (content, workspace_id, namespace) VALUES (?, 'ws_fixture_84', 'shared')")
        .run('Decision: Orphan memory intentionally missing vector for doctor warning check');
      closeDatabase();
      console.log(JSON.stringify({ ok: true, contradictions: parsed.contradictions_detected }));
    `], {
      cwd: ws,
      encoding: 'utf8',
      timeout: 30000,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOME: home,
        USERPROFILE: home,
        SCOPEKEEP_DIR: join(home, '.scopekeep'),
        SCOPEKEEP_DB: dbPath,
        SCOPEKEEP_DB_KEY: FIXTURE_KEY_MATERIAL,
        SCOPEKEEP_WORKSPACE_ROOT: ws,
        SCOPEKEEP_WORKSPACE_ID: 'ws_fixture_84',
        SCOPEKEEP_AUTO_SUPERSEDE: '1',
        SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1'
      }
    });
    assert.equal(verify.status, 0, `${verify.stdout}\n${verify.stderr}`);

    // 3. Doctor must WARN when active memories are missing from memories_vec.
    const docRes = spawnSync(process.execPath, [INDEX_JS, 'doctor', '--json'], {
      cwd: ws,
      encoding: 'utf8',
      timeout: 30000,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOME: home,
        USERPROFILE: home,
        SCOPEKEEP_DIR: join(home, '.scopekeep'),
        SCOPEKEEP_DB: dbPath,
        SCOPEKEEP_DB_KEY: FIXTURE_KEY_MATERIAL,
        SCOPEKEEP_WORKSPACE_ROOT: ws,
        SCOPEKEEP_WORKSPACE_ID: 'ws_fixture_84',
        SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1'
      }
    });
    assert.equal(docRes.status, 0, `${docRes.stdout}\n${docRes.stderr}`);
    const payload = JSON.parse(docRes.stdout);
    const vecCheck = payload.checks.find(c => c.label === 'Vector backend');
    assert.equal(vecCheck?.state, 'WARN', JSON.stringify(vecCheck));
    assert.match(vecCheck?.detail || '', /1 active memory\(ies\) missing vector embeddings/);
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

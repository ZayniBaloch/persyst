import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import * as sqliteVec from 'sqlite-vec';
import {
  isNativeAddonAbiError,
  formatNativeAddonError,
  openSqliteConnection
} from '../src/sqlite-compat.js';

function isMuslLinux() {
  if (process.platform !== 'linux') return false;
  if (existsSync('/etc/alpine-release')) return true;
  try {
    const report = process.report?.getReport?.();
    if (report?.header && report.header.glibcVersionRuntime) return false;
  } catch (_) {}
  try {
    return readFileSync('/usr/bin/ldd', 'utf8').includes('musl');
  } catch (_) {
    return false;
  }
}

test('isNativeAddonAbiError recognizes NODE_MODULE_VERSION and ERR_DLOPEN_FAILED', () => {
  const abiErr = Object.assign(
    new Error(
      "The module 'better_sqlite3.node' was compiled against a different Node.js version using " +
      'NODE_MODULE_VERSION 137. This version of Node.js requires NODE_MODULE_VERSION 147.'
    ),
    { code: 'ERR_DLOPEN_FAILED' }
  );
  assert.equal(isNativeAddonAbiError(abiErr), true);

  const bindingsErr = new Error('Could not locate the bindings file. Tried: better_sqlite3.node');
  assert.equal(isNativeAddonAbiError(bindingsErr), true);

  const busyErr = Object.assign(new Error('SQLITE_BUSY: database is locked'), { code: 'SQLITE_BUSY' });
  assert.equal(isNativeAddonAbiError(busyErr), false);
});

test('formatNativeAddonError preserves cause and includes recovery steps', () => {
  const root = Object.assign(new Error('NODE_MODULE_VERSION 137 vs 147'), { code: 'ERR_DLOPEN_FAILED' });
  const formatted = formatNativeAddonError(root, 'Encryption required.');
  assert.equal(formatted.cause, root);
  assert.equal(formatted.code, 'ERR_SQLITE_ABI_MISMATCH');
  assert.match(formatted.message, /NODE_MODULE_VERSION/);
  assert.match(formatted.message, /npm rebuild better-sqlite3-multiple-ciphers/);
  assert.match(formatted.message, /Node\.js 20, 22, or 24 LTS/);
  assert.doesNotMatch(formatted.message, /rm -rf ~\/\.npm\/_npx/);
});

test('musl detection is false on glibc Linux hosts used by the default CI image', { skip: process.platform !== 'linux' && 'Linux-only libc probe' }, () => {
  if (existsSync('/etc/alpine-release')) {
    assert.equal(isMuslLinux(), true);
  } else {
    assert.equal(isMuslLinux(), false);
  }
});

const [maj,min]=process.versions.node.split('.').map(Number); const hasNodeSqlite=maj>22||(maj===22&&min>=5);
test('node:sqlite compatibility wrapper supports pragmas, transactions, pluck, and sqlite-vec', { skip: !hasNodeSqlite && 'node:sqlite requires Node >= 22.5' }, () => {
  const prevDriver = process.env.SCOPEKEEP_SQLITE_DRIVER;
  process.env.SCOPEKEEP_SQLITE_DRIVER = 'node';
  let connection;
  try {
    const opened = openSqliteConnection(':memory:');
    assert.equal(opened.driver, 'node:sqlite');
    connection = opened.connection;
    assert.equal(connection.open, true);

    // Pragma (simple and full)
    connection.pragma('foreign_keys = ON');
    assert.equal(connection.pragma('foreign_keys', { simple: true }), 1);
    const ver = connection.pragma('data_version', { simple: true });
    assert.equal(typeof ver, 'number');

    // Schema, undefined/boolean binding, plain prototype rows, pluck
    connection.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT, flag INTEGER)');
    const ins = connection.prepare('INSERT INTO items (label, flag) VALUES (?, ?)');
    const r1 = ins.run(undefined, true);
    assert.equal(r1.changes, 1);
    assert.equal(typeof r1.lastInsertRowid, 'number');

    const row = connection.prepare('SELECT * FROM items WHERE id = ?').get(r1.lastInsertRowid);
    assert.equal(Object.getPrototypeOf(row), Object.prototype);
    assert.deepEqual(row, { id: r1.lastInsertRowid, label: null, flag: 1 });

    const labels = connection.prepare('SELECT flag FROM items').pluck().all();
    assert.deepEqual(labels, [1]);

    // Transactions + rollback + nested savepoints
    const insertBoth = connection.transaction((a, b) => {
      ins.run(a, true);
      ins.run(b, false);
    });
    insertBoth('alpha', 'beta');
    assert.equal(connection.prepare('SELECT COUNT(*) AS c FROM items').get().c, 3);

    const failingTx = connection.transaction(() => {
      ins.run('will-rollback', false);
      throw new Error('boom');
    });
    assert.throws(() => failingTx(), /boom/);
    assert.equal(connection.prepare('SELECT COUNT(*) AS c FROM items').get().c, 3);

    // sqlite-vec extension loading & vector KNN.
    // Official sqlite-vec Linux prebuilds are glibc-linked, so musl/Alpine
    // cannot dlopen vec0.so. Production already falls back to the JS backend.
    let sqliteVecLoaded = false;
    try {
      sqliteVec.load(connection);
      sqliteVecLoaded = true;
    } catch (err) {
      if (!isMuslLinux()) throw err;
      assert.match(String(err.message || err), /shared library|cannot open|ERR_LOAD_SQLITE_EXTENSION|Error loading/i);
    }
    if (sqliteVecLoaded) {
      connection.exec('CREATE VIRTUAL TABLE test_vec USING vec0(embedding float[4])');
      const vec = new Float32Array([1, 0, 0, 0]);
      const buf = Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
      connection.prepare('INSERT OR REPLACE INTO test_vec (rowid, embedding) VALUES (?, ?)').run(BigInt(1), buf);
      const hits = connection
        .prepare('SELECT rowid, distance FROM test_vec WHERE embedding MATCH ? AND k = ?')
        .all(buf, 1);
      assert.equal(hits.length, 1);
      assert.equal(hits[0].rowid, 1);
      assert.equal(hits[0].distance, 0);
    }

    // Fails closed if encryption is required on node:sqlite
    assert.throws(
      () => openSqliteConnection(':memory:', { requireEncryption: true }),
      /encrypted SQLCipher/
    );
  } finally {
    if (connection) connection.close();
    assert.equal(connection?.open, false);
    if (prevDriver === undefined) delete process.env.SCOPEKEEP_SQLITE_DRIVER;
    else process.env.SCOPEKEEP_SQLITE_DRIVER = prevDriver;
  }
});

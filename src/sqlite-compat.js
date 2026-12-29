/**
 * sqlite-compat.js — Resilient SQLite Driver Loader & Compatibility Shim
 *
 * Defaults to `sqlite-wasm-cipher` (SQLite3MultipleCiphers compiled to WASM
 * with a synchronous Node `fs` VFS), eliminating native-addon Node ABI
 * crashes across Node 20/22/24/26, Linux (glibc/musl), macOS, and Windows (#84).
 *
 * Explicit opt-ins via `SCOPEKEEP_SQLITE_DRIVER`:
 *   - `wasm` / `sqlite-wasm-cipher` (default): ABI-independent SQLCipher WASM
 *   - `native` / `better-sqlite3-multiple-ciphers`: optional native rollback if installed
 *   - `node` / `node:sqlite`: Node.js built-in unencrypted `node:sqlite` (test/debug)
 */

import { createRequire } from 'module';
import { existsSync, linkSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'fs';
import { randomBytes } from 'crypto';
import { dirname } from 'path';
import { openWasmSqlite, getWasmSqliteInfo, withDatabaseInitLock } from './sqlite-wasm-vfs.js';

export { withDatabaseInitLock };

/**
 * Create a key file atomically so concurrent processes starting on a fresh
 * workspace never race on `flag: 'wx'` (EEXIST) or read a 0-byte file before
 * the writer finishes flushing (#98).
 */
export function ensureKeyFileAtomic(keyPath, ensureDirFn, restrictFileFn) {
  if (!existsSync(keyPath)) {
    if (typeof ensureDirFn === 'function') ensureDirFn(dirname(keyPath));
    const tmpPath = `${keyPath}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
    const payload = `${randomBytes(32).toString('hex')}\n`;
    writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    try {
      linkSync(tmpPath, keyPath);
    } catch (err) {
      if (!err || err.code !== 'EEXIST') {
        // Filesystems without hard-link support (e.g. some Windows/FAT mounts): fall back to wx
        try {
          writeFileSync(keyPath, payload, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        } catch (wxErr) {
          if (!wxErr || wxErr.code !== 'EEXIST') throw wxErr;
        }
      }
    } finally {
      try { unlinkSync(tmpPath); } catch (_) {}
    }
  }
  if (typeof restrictFileFn === 'function') restrictFileFn(keyPath);
  return readFileSync(keyPath, 'utf8').trim();
}

const require = createRequire(import.meta.url);

const ABI_ERROR_PATTERN =
  /NODE_MODULE_VERSION|ERR_DLOPEN_FAILED|ERR_SQLITE_ABI_MISMATCH|MODULE_NOT_FOUND|was compiled against a different Node\.js version|Could not locate the bindings file|better_sqlite3\.node|better-sqlite3-multiple-ciphers|wrong ELF class|Exec format error|cannot open shared object/i;

export function isNativeAddonAbiError(err) {
  if (!err) return false;
  if (err.code === 'ERR_DLOPEN_FAILED' || err.code === 'MODULE_NOT_FOUND' || err.code === 'ERR_SQLITE_ABI_MISMATCH') return true;
  const msg = String(err.message || err);
  if (ABI_ERROR_PATTERN.test(msg)) return true;
  return Boolean(err.cause && err.cause !== err && isNativeAddonAbiError(err.cause));
}

export function nativeAddonRecoveryHint() {
  return [
    'This usually means better-sqlite3-multiple-ciphers was installed for a different Node.js ABI.',
    'Recommended fix: rebuild the native addon for this Node.js, or re-run `scopekeep init` so your editor launches the same Node.js that installed ScopeKeep:',
    '  npm rebuild better-sqlite3-multiple-ciphers',
    '  npm rebuild better-sqlite3-multiple-ciphers --build-from-source',
    '  scopekeep init',
    'If you launched via npx, use Node.js 20, 22, or 24 LTS so a matching prebuild can be installed.',
    'Clearing the npx cache is unnecessary unless a previous install is actually corrupted.'
  ].join('\n');
}

export function extractCompiledAbiVersion(err) {
  const text = String(err?.cause?.message || err?.message || err || '');
  const match = text.match(/NODE_MODULE_VERSION\s+(\d+)/i);
  return match ? match[1] : null;
}

export function formatNativeAddonError(err, reason = '') {
  const details = reason ? `${reason} ` : '';
  const original = err?.cause?.message || err?.message || err;
  const compiledAbi = extractCompiledAbiVersion(err);
  const builtFor = compiledAbi && compiledAbi !== String(process.versions.modules)
    ? ` Native addon was built for NODE_MODULE_VERSION ${compiledAbi}.`
    : '';
  const msg = [
    `[scopekeep] Native SQLite addon failed to load under ${process.execPath} (Node.js ${process.version}, NODE_MODULE_VERSION ${process.versions.modules}).${builtFor}`,
    `${details}Original error: ${original}`,
    nativeAddonRecoveryHint()
  ].join('\n');
  const wrapped = new Error(msg);
  wrapped.code = 'ERR_SQLITE_ABI_MISMATCH';
  wrapped.cause = err;
  return wrapped;
}

export function isPlaintextSqlite(path) {
  if (!path || path === ':memory:' || !existsSync(path)) return false;
  try {
    if (statSync(path).size < 16) return false;
    const header = readFileSync(path).subarray(0, 16).toString('binary');
    return header === 'SQLite format 3\u0000';
  } catch {
    return false;
  }
}

export function isEncryptedSqliteFile(path) {
  if (!path || path === ':memory:' || !existsSync(path)) return false;
  try {
    return statSync(path).size >= 16 && !isPlaintextSqlite(path);
  } catch {
    return false;
  }
}

export function probeSqliteDriver() {
  const requestedDriver = (process.env.SCOPEKEEP_SQLITE_DRIVER || '').trim().toLowerCase();
  if (requestedDriver === 'native' || requestedDriver === 'better-sqlite3-multiple-ciphers') {
    return probeNativeSqliteAddon();
  }
  if (requestedDriver === 'node' || requestedDriver === 'node:sqlite') {
    const nodeProbe = probeNodeSqlite();
    return {
      ok: nodeProbe.ok,
      driver: nodeProbe.ok ? 'node:sqlite' : null,
      abiIndependent: true,
      error: nodeProbe.error || null
    };
  }
  try {
    const info = getWasmSqliteInfo();
    const { connection } = openWasmSqlite(':memory:');
    connection.prepare('SELECT 1 AS ok').get();
    connection.close();
    return {
      ok: true,
      driver: info.driver,
      sqliteVersion: info.sqliteVersion,
      vfs: info.vfs,
      abiIndependent: true,
      error: null
    };
  } catch (err) {
    return {
      ok: false,
      driver: null,
      abiIndependent: true,
      error: err
    };
  }
}

function extractLegacyVec0Embeddings(conn, embedDim) {
  const byteLen = embedDim * 4;
  const preserved = [];
  try {
    const hasRowids = conn.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'memories_vec_rowids'"
    ).get();
    const hasChunks = conn.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'memories_vec_vector_chunks00'"
    ).get();
    if (!hasRowids || !hasChunks) return preserved;

    const validityByChunk = new Map();
    const hasChunkMeta = conn.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'memories_vec_chunks'"
    ).get();
    if (hasChunkMeta) {
      for (const meta of conn.prepare('SELECT chunk_id, validity FROM memories_vec_chunks').all()) {
        if (meta.validity) {
          validityByChunk.set(Number(meta.chunk_id), Buffer.from(meta.validity));
        }
      }
    }

    const rows = conn.prepare(`
      SELECT r.rowid AS rowid, r.id AS external_id, r.chunk_id AS chunk_id, r.chunk_offset AS chunk_offset, c.vectors AS vectors
      FROM memories_vec_rowids r
      JOIN memories_vec_vector_chunks00 c ON c.rowid = r.chunk_id
      WHERE r.chunk_id IS NOT NULL AND r.chunk_offset IS NOT NULL
    `).all();

    for (const row of rows) {
      const targetRowId = row.external_id !== null && row.external_id !== undefined
        ? Number(row.external_id)
        : Number(row.rowid);
      const offset = Number(row.chunk_offset);
      if (!Number.isFinite(targetRowId) || !Number.isInteger(offset) || offset < 0) continue;

      const validity = validityByChunk.get(Number(row.chunk_id));
      if (validity && validity.byteLength > (offset >> 3)) {
        if ((validity[offset >> 3] & (1 << (offset & 7))) === 0) continue;
      }

      const rawBlob = row.vectors;
      if (!rawBlob || rawBlob.byteLength < (offset + 1) * byteLen) continue;
      const start = offset * byteLen;
      const slice = Buffer.from(rawBlob.subarray(start, start + byteLen));
      if (slice.byteLength === byteLen) {
        preserved.push({ rowid: targetRowId, embedding: slice });
      }
    }
  } catch (_) {
    // Non-fatal: fall through cleanly if shadow tables differ from standard vec0 layout
  }
  return preserved;
}

export function ensureMemoriesVecTable(conn, vecBackend, embedDim) {
  const existing = conn.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'memories_vec'"
  ).get();
  const isLegacyVec0 = Boolean(existing?.sql && /USING\s+vec0/i.test(existing.sql));
  let preservedVectors = [];

  if (vecBackend !== 'sqlite-vec' && isLegacyVec0) {
    // Preserve all existing vec0 embeddings bit-for-bit from shadow tables before
    // dropping the legacy virtual table (#84).
    preservedVectors = extractLegacyVec0Embeddings(conn, embedDim);

    // Drop legacy vec0 virtual table and its shadow tables + auto-indexes without
    // requiring the native sqlite-vec extension to be loaded (#84).
    conn.pragma('writable_schema = ON');
    conn.exec(
      "DELETE FROM sqlite_master WHERE tbl_name = 'memories_vec' OR tbl_name LIKE 'memories_vec\\_%' ESCAPE '\\'"
    );
    conn.pragma('writable_schema = RESET');
    // Reclaim orphaned vec0 shadow-table B-tree pages so integrity_check stays 'ok'.
    try {
      conn.exec('VACUUM');
    } catch (_) {}
  }

  const createSql = vecBackend === 'sqlite-vec'
    ? `CREATE VIRTUAL TABLE IF NOT EXISTS memories_vec USING vec0(embedding float[${embedDim}])`
    : 'CREATE TABLE IF NOT EXISTS memories_vec (rowid INTEGER PRIMARY KEY, embedding BLOB NOT NULL)';

  const vecDim = conn.prepare("SELECT value FROM schema_meta WHERE key = 'vec_dimension'").get();
  const prevVecBackend = conn.prepare("SELECT value FROM schema_meta WHERE key = 'vec_backend'").get();
  const needsRecreate = !vecDim || Number(vecDim.value) !== embedDim || (prevVecBackend && prevVecBackend.value !== vecBackend) || (vecBackend !== 'sqlite-vec' && isLegacyVec0);

  if (needsRecreate) {
    try {
      conn.exec('DROP TABLE IF EXISTS memories_vec');
    } catch (_) {
      // Already cleaned via writable_schema above if vec0 module was absent
    }
    conn.exec(createSql);
    if (preservedVectors.length > 0 && vecBackend !== 'sqlite-vec') {
      const insertPreserved = conn.prepare('INSERT OR REPLACE INTO memories_vec (rowid, embedding) VALUES (?, ?)');
      const restoreAll = conn.transaction((items) => {
        for (const item of items) {
          insertPreserved.run(item.rowid, item.embedding);
        }
      });
      restoreAll(preservedVectors);
    }
    conn.prepare("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('vec_dimension', ?)").run(String(embedDim));
    conn.prepare("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('vec_backend', ?)").run(vecBackend);
    return { recreated: true, migratedFromVec0: isLegacyVec0, preservedVectors: preservedVectors.length };
  }

  try {
    conn.exec(createSql);
    if (!prevVecBackend) {
      conn.prepare("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('vec_backend', ?)").run(vecBackend);
    }
  } catch (_) {
    conn.exec('DROP TABLE IF EXISTS memories_vec');
    conn.exec(createSql);
    conn.prepare("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('vec_backend', ?)").run(vecBackend);
    return { recreated: true, migratedFromVec0: isLegacyVec0, preservedVectors: 0 };
  }

  return { recreated: false, migratedFromVec0: isLegacyVec0, preservedVectors: 0 };
}

export function configureJournalMode(conn, driver, dbPath) {
  const isMemory = !dbPath || dbPath === ':memory:';
  if (driver === 'sqlite-wasm-cipher') {
    if (!isMemory) {
      conn.pragma('busy_timeout = 10000');
      try {
        const currentMode = String(conn.pragma('journal_mode', { simple: true }) || '').toLowerCase();
        if (currentMode === 'wal') {
          try { conn.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
        }
        conn.pragma('journal_mode = DELETE');
      } catch (_) {}
    }
    return;
  }
  conn.pragma('journal_mode = WAL');
}

export function probeNativeSqliteAddon() {
  try {
    if (process.env.SCOPEKEEP_SIMULATE_ABI_MISMATCH === '1') {
      const sim = new Error(`The module 'better_sqlite3.node' was compiled against a different Node.js version using NODE_MODULE_VERSION 999. This version of Node.js requires NODE_MODULE_VERSION ${process.versions.modules}.`);
      sim.code = 'ERR_DLOPEN_FAILED';
      throw sim;
    }
    const BetterSqlite3 = require('better-sqlite3-multiple-ciphers');
    const conn = new BetterSqlite3(':memory:');
    conn.close();
    return { ok: true, driver: 'better-sqlite3-multiple-ciphers', error: null };
  } catch (err) {
    return { ok: false, driver: null, error: err, abiMismatch: isNativeAddonAbiError(err) };
  }
}

export function probeNodeSqlite() {
  try {
    require('node:sqlite');
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: err };
  }
}

export function formatCliDatabaseError(err) {
  if (!err) return 'Unknown database error.';
  if (isNativeAddonAbiError(err) || err.code === 'ERR_SQLITE_ABI_MISMATCH') {
    return err.code === 'ERR_SQLITE_ABI_MISMATCH' && String(err.message || '').includes('Native SQLite addon')
      ? err.message
      : formatNativeAddonError(err).message;
  }
  const message = err.message || String(err);
  if ((process.argv.includes('--debug') || process.env.SCOPEKEEP_DEBUG === '1') && err.stack) {
    return err.stack;
  }
  return message;
}

function normalizeBindValue(value) {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Float32Array) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return value;
}

function normalizeBindArgs(args) {
  if (args.length === 0) return args;
  return args.map(arg => {
    if (arg && typeof arg === 'object' && !ArrayBuffer.isView(arg) && !Buffer.isBuffer(arg) && !(arg instanceof Date)) {
      const normalized = {};
      for (const [k, v] of Object.entries(arg)) {
        normalized[k] = normalizeBindValue(v);
      }
      return normalized;
    }
    return normalizeBindValue(arg);
  });
}

function toPlainRow(row) {
  if (row && typeof row === 'object' && !Array.isArray(row) && Object.getPrototypeOf(row) === null) {
    return { ...row };
  }
  return row;
}

function normalizeRowId(value) {
  if (typeof value === 'bigint' && value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER)) {
    return Number(value);
  }
  return value;
}

function wrapNodeSqliteStatement(rawStmt) {
  let pluckMode = false;

  const stmt = {
    run(...args) {
      const res = rawStmt.run(...normalizeBindArgs(args));
      return {
        changes: Number(res.changes),
        lastInsertRowid: normalizeRowId(res.lastInsertRowid)
      };
    },
    get(...args) {
      const row = toPlainRow(rawStmt.get(...normalizeBindArgs(args)));
      if (row === undefined) return undefined;
      if (pluckMode) {
        return Array.isArray(row) ? row[0] : Object.values(row)[0];
      }
      return row;
    },
    all(...args) {
      const rows = rawStmt.all(...normalizeBindArgs(args)).map(toPlainRow);
      if (pluckMode) {
        return rows.map(row => (Array.isArray(row) ? row[0] : Object.values(row)[0]));
      }
      return rows;
    },
    *iterate(...args) {
      for (const rawRow of rawStmt.iterate(...normalizeBindArgs(args))) {
        const row = toPlainRow(rawRow);
        yield pluckMode ? (Array.isArray(row) ? row[0] : Object.values(row)[0]) : row;
      }
    },
    pluck(toggle = true) {
      pluckMode = Boolean(toggle);
      return stmt;
    },
    raw(toggle = true) {
      if (typeof rawStmt.setReturnArrays === 'function') {
        rawStmt.setReturnArrays(Boolean(toggle));
      }
      return stmt;
    }
  };

  return stmt;
}

function wrapNodeSqliteDatabase(rawDb) {
  let isOpen = true;
  let txDepth = 0;

  const wrapped = {
    driver: 'node:sqlite',
    get open() {
      return isOpen;
    },
    exec(sql) {
      rawDb.exec(sql);
      return wrapped;
    },
    prepare(sql) {
      return wrapNodeSqliteStatement(rawDb.prepare(sql));
    },
    pragma(sql, options = {}) {
      const rows = rawDb.prepare(`PRAGMA ${sql}`).all().map(toPlainRow);
      if (options && options.simple) {
        if (rows.length === 0) return undefined;
        return Object.values(rows[0])[0];
      }
      return rows;
    },
    transaction(fn) {
      const runTx = (...args) => {
        const depth = txDepth++;
        const savepoint = depth > 0 ? `scopekeep_sp_${depth}` : null;
        rawDb.exec(savepoint ? `SAVEPOINT ${savepoint}` : 'BEGIN');
        try {
          const result = fn(...args);
          rawDb.exec(savepoint ? `RELEASE SAVEPOINT ${savepoint}` : 'COMMIT');
          return result;
        } catch (err) {
          try {
            rawDb.exec(savepoint ? `ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}` : 'ROLLBACK');
          } catch (_) {}
          throw err;
        } finally {
          txDepth--;
        }
      };
      runTx.immediate = runTx;
      runTx.exclusive = runTx;
      runTx.deferred = runTx;
      return runTx;
    },
    loadExtension(extensionPath) {
      rawDb.loadExtension(extensionPath);
      return wrapped;
    },
    close() {
      if (isOpen) {
        rawDb.close();
        isOpen = false;
      }
      return wrapped;
    }
  };

  return wrapped;
}

function openNodeSqlite(dbPath, { readonly = false } = {}) {
  const { DatabaseSync } = require('node:sqlite');
  const rawDb = new DatabaseSync(dbPath, {
    allowExtension: !readonly,
    readOnly: Boolean(readonly)
  });
  return {
    connection: wrapNodeSqliteDatabase(rawDb),
    driver: 'node:sqlite'
  };
}

/**
 * Open a SQLite database connection.
 *
 * Defaults to `sqlite-wasm-cipher` (SQLite3MultipleCiphers WASM, ABI-independent).
 * Supports `SCOPEKEEP_SQLITE_DRIVER=native` (optional `better-sqlite3-multiple-ciphers`
 * rollback if installed) and `SCOPEKEEP_SQLITE_DRIVER=node` (`node:sqlite` unencrypted).
 *
 * @param {string} dbPath
 * @param {object} [options]
 * @param {boolean} [options.readonly=false]
 * @param {boolean} [options.allowNodeFallback=true]
 * @param {boolean} [options.requireEncryption=false]
 * @param {(err: Error) => void} [options.onFallback]
 * @returns {{ connection: object, driver: 'sqlite-wasm-cipher' | 'better-sqlite3-multiple-ciphers' | 'node:sqlite' }}
 */
export function openSqliteConnection(dbPath, options = {}) {
  const {
    readonly = false,
    allowNodeFallback = true,
    requireEncryption = false,
    onFallback = null
  } = options;

  const requestedDriver = (process.env.SCOPEKEEP_SQLITE_DRIVER || '').trim().toLowerCase();
  if (requestedDriver === 'node' || requestedDriver === 'node:sqlite') {
    if (requireEncryption) {
      throw new Error(
        '[scopekeep] SCOPEKEEP_SQLITE_DRIVER=node cannot be used with an encrypted SQLCipher database.'
      );
    }
    return openNodeSqlite(dbPath, { readonly });
  }

  if (requestedDriver !== 'native' && requestedDriver !== 'better-sqlite3-multiple-ciphers') {
    return openWasmSqlite(dbPath, { readonly });
  }

  try {
    if (process.env.SCOPEKEEP_SIMULATE_ABI_MISMATCH === '1') {
      const sim = new Error(`The module 'better_sqlite3.node' was compiled against a different Node.js version using NODE_MODULE_VERSION 999. This version of Node.js requires NODE_MODULE_VERSION ${process.versions.modules}.`);
      sim.code = 'ERR_DLOPEN_FAILED';
      throw sim;
    }
    const BetterSqlite3 = require('better-sqlite3-multiple-ciphers');
    const conn = readonly ? new BetterSqlite3(dbPath, { readonly: true }) : new BetterSqlite3(dbPath);
    return {
      connection: conn,
      driver: 'better-sqlite3-multiple-ciphers'
    };
  } catch (err) {
    if (!isNativeAddonAbiError(err)) {
      throw err;
    }
    if (!allowNodeFallback || requireEncryption) {
      const reason = requireEncryption
        ? 'Cannot fall back to built-in node:sqlite because SQLCipher encryption is required for this database.'
        : 'Fallback to built-in node:sqlite is disabled.';
      throw formatNativeAddonError(err, reason);
    }
    try {
      const fallback = openNodeSqlite(dbPath, { readonly });
      if (typeof onFallback === 'function') onFallback(err);
      return fallback;
    } catch (fallbackErr) {
      throw formatNativeAddonError(
        err,
        `Built-in node:sqlite fallback was also unavailable (${fallbackErr?.message || fallbackErr}).`
      );
    }
  }
}

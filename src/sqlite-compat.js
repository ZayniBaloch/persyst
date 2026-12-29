/**
 * sqlite-compat.js — Resilient SQLite Driver Loader & Compatibility Shim
 *
 * Opens databases with `better-sqlite3-multiple-ciphers` (for full SQLCipher
 * encryption-at-rest support) and automatically falls back to Node.js's
 * built-in `node:sqlite` (`DatabaseSync`, Node >= 22.5) when the native
 * `.node` addon fails to load due to a `NODE_MODULE_VERSION` ABI mismatch
 * (for example, when `npx` reuses a cached binary after a Node.js upgrade).
 */

import { createRequire } from 'module';
import { existsSync, readFileSync, statSync } from 'fs';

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
 * Open a SQLite database connection with automatic ABI-mismatch fallback to `node:sqlite`.
 *
 * @param {string} dbPath
 * @param {object} [options]
 * @param {boolean} [options.readonly=false]
 * @param {boolean} [options.allowNodeFallback=true]
 * @param {boolean} [options.requireEncryption=false]
 * @param {(err: Error) => void} [options.onFallback]
 * @returns {{ connection: object, driver: 'better-sqlite3-multiple-ciphers' | 'node:sqlite' }}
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

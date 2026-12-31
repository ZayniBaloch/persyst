/**
 * sqlite-wasm-vfs.js — SQLite3MultipleCiphers WASM Driver + Synchronous Node `fs` VFS
 *
 * Replaces native `better-sqlite3-multiple-ciphers` with `sqlite-wasm-cipher`
 * so ScopeKeep works identically across Node 20/22/24/26, Linux (glibc/musl),
 * macOS (arm64/x64), and Windows with zero native addons and zero ABI lock-in (#84).
 *
 * On-disk format is 100% identical to `better-sqlite3-multiple-ciphers`
 * (SQLite3MultipleCiphers default ChaCha20), verified bidirectionally.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import sqlite3InitModule from 'sqlite-wasm-cipher';

const VFS_BASE_NAME = 'nodefs';
export const WASM_CIPHER_VFS_NAME = `multipleciphers-${VFS_BASE_NAME}`;

// One-time top-level ESM initialization (~30ms).
// Silence print/printErr so WASM never writes to stdout (stdio MCP transport!).
const sqlite3 = await sqlite3InitModule({
  print: () => {},
  printErr: () => {}
});

const { capi, wasm } = sqlite3;

const sleepArray = new Int32Array(new SharedArrayBuffer(4));
function syncSleepMs(ms) {
  if (ms <= 0) return;
  try {
    Atomics.wait(sleepArray, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Fallback spin if Atomics.wait is unavailable on this thread.
    }
  }
}

const openFiles = new Map();
const shmStateByPath = new Map();
const lockStateByPath = new Map();
const activeInitLocks = new Set();

const STALE_LOCK_DEAD_PID_GRACE_MS = 50;
const STALE_LOCK_MAX_AGE_MS = 60_000;

function canonicalLockKey(filePath) {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

function isLockfileHeldByOtherLiveProcess(lockPath) {
  try {
    const raw = fs.readFileSync(lockPath, 'utf8').trim();
    const meta = JSON.parse(raw);
    const pid = Number(meta?.pid);
    const ageMs = Date.now() - Number(meta?.ts || 0);
    if (pid === process.pid) return false;
    if (pid && !isPidAlive(pid) && ageMs > STALE_LOCK_DEAD_PID_GRACE_MS) {
      return false;
    }
    if (ageMs > STALE_LOCK_MAX_AGE_MS) {
      return false;
    }
    return true;
  } catch (err) {
    if (err && err.code === 'ENOENT') return false;
    try {
      const st = fs.statSync(lockPath);
      return Date.now() - st.mtimeMs <= STALE_LOCK_MAX_AGE_MS;
    } catch {
      return false;
    }
  }
}

function tryAcquireLockfile(lockPath) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockPath, 'wx', 0o600);
      try {
        fs.writeSync(fd, `${JSON.stringify({ pid: process.pid, ts: Date.now() })}\n`);
      } finally {
        fs.closeSync(fd);
      }
      return true;
    } catch (err) {
      if (!err || err.code !== 'EEXIST') return false;
      try {
        const raw = fs.readFileSync(lockPath, 'utf8').trim();
        const meta = JSON.parse(raw);
        const pid = Number(meta?.pid);
        const ageMs = Date.now() - Number(meta?.ts || 0);
        if (pid && pid !== process.pid && !isPidAlive(pid) && ageMs > STALE_LOCK_DEAD_PID_GRACE_MS) {
          fs.unlinkSync(lockPath);
          continue;
        }
        if (ageMs > STALE_LOCK_MAX_AGE_MS) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch (readErr) {
        if (readErr && readErr.code === 'ENOENT') continue;
        try {
          const st = fs.statSync(lockPath);
          if (Date.now() - st.mtimeMs > STALE_LOCK_MAX_AGE_MS) {
            fs.unlinkSync(lockPath);
            continue;
          }
        } catch {
          continue;
        }
      }
      return false;
    }
  }
  return false;
}

function releaseLockfile(lockPath) {
  try {
    fs.unlinkSync(lockPath);
  } catch {
    // Ignore ENOENT / cleanup race
  }
}

function getLockState(filePath) {
  const key = canonicalLockKey(filePath);
  let st = lockStateByPath.get(key);
  if (!st) {
    st = {
      key,
      lockPath: `${path.resolve(filePath)}.lock`,
      holders: new Map(),
      hasOsLock: false
    };
    lockStateByPath.set(key, st);
  }
  return st;
}

function releaseFileLock(pFile, f) {
  if (!f || !f.isMainDb) return;
  const key = canonicalLockKey(f.path);
  const st = lockStateByPath.get(key);
  if (!st) return;
  st.holders.delete(pFile);
  if (st.holders.size === 0) {
    if (st.hasOsLock) {
      releaseLockfile(st.lockPath);
      st.hasOsLock = false;
    }
    lockStateByPath.delete(key);
  }
}

// Clean up any lockfiles owned by this process on normal exit.
process.once('exit', () => {
  for (const st of lockStateByPath.values()) {
    if (st.hasOsLock) {
      releaseLockfile(st.lockPath);
      st.hasOsLock = false;
    }
  }
  for (const initLockPath of activeInitLocks) {
    releaseLockfile(initLockPath);
  }
  activeInitLocks.clear();
});

/**
 * Serialize first-time database creation, key generation, `PRAGMA key`, and
 * schema DDL across concurrent processes using an atomic `<dbPath>.init.lock`
 * file (#98). Prevents SQLITE_NOTADB races when multiple MCP servers start
 * simultaneously against a brand-new encrypted workspace or global DB.
 */
export function withDatabaseInitLock(dbPath, fn, { timeoutMs = 15000 } = {}) {
  if (!dbPath || dbPath === ':memory:') {
    return fn();
  }
  const resolvedPath = path.resolve(dbPath);
  const lockPath = `${resolvedPath}.init.lock`;
  try {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  } catch {
    // Caller's ensurePrivateDir will surface permission errors if any
  }

  const deadline = Date.now() + timeoutMs;
  let acquired = false;
  let backoffMs = 5;
  while (Date.now() < deadline) {
    if (tryAcquireLockfile(lockPath)) {
      acquired = true;
      break;
    }
    syncSleepMs(backoffMs);
    backoffMs = Math.min(50, Math.ceil(backoffMs * 1.5));
  }
  if (!acquired) {
    throw new Error(`[scopekeep] Timed out waiting for database initialization lock: ${lockPath}`);
  }

  activeInitLocks.add(lockPath);
  try {
    return fn();
  } finally {
    activeInitLocks.delete(lockPath);
    releaseLockfile(lockPath);
  }
}

// ============================================================
// REGISTER SYNCHRONOUS NODE `fs` VFS + SQLITE3MC WRAPPER
// ============================================================

const ioStruct = new capi.sqlite3_io_methods();
const vfsStruct = new capi.sqlite3_vfs();

ioStruct.$iVersion = 2;
vfsStruct.$iVersion = 2;
vfsStruct.$szOsFile = capi.sqlite3_file.structInfo.sizeof;
vfsStruct.$mxPathname = 1024;

sqlite3.vfs.installVfs({
  io: {
    struct: ioStruct,
    methods: {
      xClose(pFile) {
        const f = openFiles.get(pFile);
        if (!f) return capi.SQLITE_OK;
        openFiles.delete(pFile);
        if (f.lockLevel > capi.SQLITE_LOCK_NONE) {
          releaseFileLock(pFile, f);
          f.lockLevel = capi.SQLITE_LOCK_NONE;
        }
        try {
          fs.closeSync(f.fd);
        } catch {
          // ignore close errors
        }
        if (f.deleteOnClose && f.path) {
          try {
            fs.unlinkSync(f.path);
          } catch {
            // ignore delete-on-close errors
          }
        }
        return capi.SQLITE_OK;
      },

      xRead(pFile, pDest, iAmt, iOfst) {
        const f = openFiles.get(pFile);
        if (!f) return capi.SQLITE_IOERR_READ;
        try {
          const heap = wasm.heap8u();
          const buf = Buffer.allocUnsafe(iAmt);
          let totalRead = 0;
          const baseOffset = Number(iOfst);
          while (totalRead < iAmt) {
            const n = fs.readSync(f.fd, buf, totalRead, iAmt - totalRead, baseOffset + totalRead);
            if (n === 0) break;
            totalRead += n;
          }
          if (totalRead > 0) {
            heap.set(buf.subarray(0, totalRead), pDest);
          }
          if (totalRead < iAmt) {
            heap.fill(0, pDest + totalRead, pDest + iAmt);
            return capi.SQLITE_IOERR_SHORT_READ;
          }
          return capi.SQLITE_OK;
        } catch {
          return capi.SQLITE_IOERR_READ;
        }
      },

      xWrite(pFile, pSrc, iAmt, iOfst) {
        const f = openFiles.get(pFile);
        if (!f) return capi.SQLITE_IOERR_WRITE;
        try {
          const heap = wasm.heap8u();
          const slice = Buffer.from(heap.buffer, heap.byteOffset + pSrc, iAmt);
          let written = 0;
          const baseOffset = Number(iOfst);
          while (written < iAmt) {
            const n = fs.writeSync(f.fd, slice, written, iAmt - written, baseOffset + written);
            if (n <= 0) return capi.SQLITE_IOERR_WRITE;
            written += n;
          }
          return capi.SQLITE_OK;
        } catch {
          return capi.SQLITE_IOERR_WRITE;
        }
      },

      xTruncate(pFile, size) {
        const f = openFiles.get(pFile);
        if (!f) return capi.SQLITE_IOERR_TRUNCATE;
        try {
          fs.ftruncateSync(f.fd, Number(size));
          return capi.SQLITE_OK;
        } catch {
          return capi.SQLITE_IOERR_TRUNCATE;
        }
      },

      xSync(pFile, _flags) {
        const f = openFiles.get(pFile);
        if (!f) return capi.SQLITE_IOERR_FSYNC;
        if (f.readonly) return capi.SQLITE_OK;
        try {
          fs.fsyncSync(f.fd);
        } catch {
          // Some virtual filesystems reject fsync; ignore non-fatal errors
        }
        return capi.SQLITE_OK;
      },

      xFileSize(pFile, pSize) {
        const f = openFiles.get(pFile);
        if (!f) return capi.SQLITE_IOERR_FSTAT;
        try {
          const st = fs.fstatSync(f.fd);
          wasm.poke(pSize, BigInt(st.size), 'i64');
          return capi.SQLITE_OK;
        } catch {
          return capi.SQLITE_IOERR_FSTAT;
        }
      },

      xLock(pFile, eLock) {
        const f = openFiles.get(pFile);
        if (!f) return capi.SQLITE_IOERR_LOCK;
        if (eLock <= f.lockLevel) return capi.SQLITE_OK;
        if (!f.isMainDb) {
          f.lockLevel = eLock;
          return capi.SQLITE_OK;
        }

        const st = getLockState(f.path);
        for (const [otherPtr, otherLvl] of st.holders) {
          if (otherPtr === pFile) continue;
          if (eLock >= capi.SQLITE_LOCK_EXCLUSIVE && otherLvl >= capi.SQLITE_LOCK_SHARED) {
            return capi.SQLITE_BUSY;
          }
          if (eLock >= capi.SQLITE_LOCK_RESERVED && otherLvl >= capi.SQLITE_LOCK_RESERVED) {
            return capi.SQLITE_BUSY;
          }
          if (eLock >= capi.SQLITE_LOCK_SHARED && otherLvl >= capi.SQLITE_LOCK_PENDING) {
            return capi.SQLITE_BUSY;
          }
        }

        if (!st.hasOsLock) {
          if (f.readonly) {
            if (isLockfileHeldByOtherLiveProcess(st.lockPath)) {
              return capi.SQLITE_BUSY;
            }
          } else {
            if (!tryAcquireLockfile(st.lockPath)) {
              return capi.SQLITE_BUSY;
            }
            st.hasOsLock = true;
          }
        }

        st.holders.set(pFile, eLock);
        f.lockLevel = eLock;
        return capi.SQLITE_OK;
      },

      xUnlock(pFile, eLock) {
        const f = openFiles.get(pFile);
        if (!f) return capi.SQLITE_OK;
        if (eLock >= f.lockLevel) return capi.SQLITE_OK;
        f.lockLevel = eLock;
        if (f.isMainDb) {
          if (eLock === capi.SQLITE_LOCK_NONE) {
            releaseFileLock(pFile, f);
          } else {
            const st = getLockState(f.path);
            st.holders.set(pFile, eLock);
          }
        }
        return capi.SQLITE_OK;
      },

      xCheckReservedLock(pFile, pResOut) {
        const f = openFiles.get(pFile);
        let reserved = 0;
        if (f && f.isMainDb) {
          const st = lockStateByPath.get(canonicalLockKey(f.path));
          if (st) {
            for (const [otherPtr, otherLvl] of st.holders) {
              if (otherPtr !== pFile && otherLvl >= capi.SQLITE_LOCK_RESERVED) {
                reserved = 1;
                break;
              }
            }
          }
          if (!reserved && (!st || !st.hasOsLock)) {
            const lockPath = st ? st.lockPath : `${path.resolve(f.path)}.lock`;
            if (isLockfileHeldByOtherLiveProcess(lockPath)) {
              reserved = 1;
            }
          }
        }
        wasm.poke(pResOut, reserved, 'i32');
        return capi.SQLITE_OK;
      },

      xFileControl(pFile, op, pArg) {
        const f = openFiles.get(pFile);
        if (op === capi.SQLITE_FCNTL_SIZE_HINT) return capi.SQLITE_OK;
        if (op === capi.SQLITE_FCNTL_SYNC) return capi.SQLITE_OK;
        if (op === capi.SQLITE_FCNTL_COMMIT_PHASETWO) return capi.SQLITE_OK;
        if (op === capi.SQLITE_FCNTL_PERSIST_WAL) return capi.SQLITE_OK;
        if (op === capi.SQLITE_FCNTL_HAS_MOVED) {
          wasm.poke(pArg, 0, 'i32');
          return capi.SQLITE_OK;
        }
        if (op === capi.SQLITE_FCNTL_LOCKSTATE) {
          wasm.poke(pArg, f ? f.lockLevel : capi.SQLITE_LOCK_NONE, 'i32');
          return capi.SQLITE_OK;
        }
        return capi.SQLITE_NOTFOUND;
      },

      xSectorSize() {
        return 4096;
      },

      xDeviceCharacteristics() {
        return 0;
      },

      xShmMap(pFile, iPg, pgsz, bExtend, pp) {
        const f = openFiles.get(pFile);
        if (!f) return capi.SQLITE_IOERR_SHMMAP;
        const key = canonicalLockKey(f.path);
        let shm = shmStateByPath.get(key);
        if (!shm) {
          shm = { regions: new Map(), refs: new Set(), locks: new Int32Array(8) };
          shmStateByPath.set(key, shm);
        }
        shm.refs.add(pFile);
        let reg = shm.regions.get(iPg);
        if (!reg) {
          if (!bExtend) {
            wasm.pokePtr(pp, 0);
            return capi.SQLITE_OK;
          }
          const ptr = wasm.alloc(pgsz);
          wasm.heap8u().fill(0, ptr, ptr + pgsz);
          reg = { ptr, size: pgsz };
          shm.regions.set(iPg, reg);
        }
        wasm.pokePtr(pp, reg.ptr);
        return capi.SQLITE_OK;
      },

      xShmLock(pFile, offset, n, flags) {
        const f = openFiles.get(pFile);
        if (!f) return capi.SQLITE_IOERR_SHMLOCK;
        const shm = shmStateByPath.get(canonicalLockKey(f.path));
        if (!shm) return capi.SQLITE_OK;
        const isUnlock = Boolean(flags & capi.SQLITE_SHM_UNLOCK);
        const isExclusive = Boolean(flags & capi.SQLITE_SHM_EXCLUSIVE);
        if (isUnlock) {
          for (let i = offset; i < offset + n; i++) {
            if (isExclusive) {
              shm.locks[i] = 0;
            } else if (shm.locks[i] > 0) {
              shm.locks[i] -= 1;
            }
          }
          return capi.SQLITE_OK;
        }
        for (let i = offset; i < offset + n; i++) {
          if (isExclusive) {
            if (shm.locks[i] !== 0) return capi.SQLITE_BUSY;
          } else {
            if (shm.locks[i] < 0) return capi.SQLITE_BUSY;
          }
        }
        for (let i = offset; i < offset + n; i++) {
          shm.locks[i] = isExclusive ? -1 : shm.locks[i] + 1;
        }
        return capi.SQLITE_OK;
      },

      xShmBarrier() {
        // Single-threaded JS execution provides memory barrier semantics
      },

      xShmUnmap(pFile, deleteFlag) {
        const f = openFiles.get(pFile);
        if (!f) return capi.SQLITE_OK;
        const key = canonicalLockKey(f.path);
        const shm = shmStateByPath.get(key);
        if (shm) {
          shm.refs.delete(pFile);
          if (shm.refs.size === 0) {
            for (const reg of shm.regions.values()) {
              try {
                wasm.dealloc(reg.ptr);
              } catch {
                // ignore
              }
            }
            shm.regions.clear();
            shmStateByPath.delete(key);
          }
        }
        if (deleteFlag && f.path) {
          try {
            fs.unlinkSync(`${f.path}-shm`);
          } catch {
            // ignore ENOENT
          }
        }
        return capi.SQLITE_OK;
      }
    }
  },
  vfs: {
    struct: vfsStruct,
    name: VFS_BASE_NAME,
    asDefault: false,
    methods: {
      xOpen(_pVfs, zName, pFile, flags, pOutFlags) {
        const isTemp = !zName;
        const filePath = isTemp
          ? path.join(os.tmpdir(), `scopekeep-wasm-tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`)
          : wasm.cstrToJs(zName);
        const readonly = Boolean(flags & capi.SQLITE_OPEN_READONLY);
        const create = Boolean(flags & capi.SQLITE_OPEN_CREATE);
        const exclusive = Boolean(flags & capi.SQLITE_OPEN_EXCLUSIVE);
        const deleteOnClose = isTemp || Boolean(flags & capi.SQLITE_OPEN_DELETEONCLOSE);
        const isMainDb = Boolean(flags & capi.SQLITE_OPEN_MAIN_DB);

        let openFlags = readonly ? fs.constants.O_RDONLY : fs.constants.O_RDWR;
        if (!readonly && create) openFlags |= fs.constants.O_CREAT;
        if (!readonly && create && exclusive) openFlags |= fs.constants.O_EXCL;

        try {
          if (!readonly && create) {
            fs.mkdirSync(path.dirname(filePath), { recursive: true });
          }
          const fd = fs.openSync(filePath, openFlags, 0o600);
          wasm.pokePtr(pFile, ioStruct.pointer);
          openFiles.set(pFile, {
            fd,
            path: filePath,
            readonly,
            deleteOnClose,
            isMainDb,
            lockLevel: capi.SQLITE_LOCK_NONE
          });
          if (pOutFlags) wasm.poke(pOutFlags, flags, 'i32');
          return capi.SQLITE_OK;
        } catch {
          return capi.SQLITE_CANTOPEN;
        }
      },

      xDelete(_pVfs, zName) {
        const filePath = wasm.cstrToJs(zName);
        try {
          fs.unlinkSync(filePath);
          return capi.SQLITE_OK;
        } catch (err) {
          if (err && err.code === 'ENOENT') return capi.SQLITE_IOERR_DELETE_NOENT;
          return capi.SQLITE_IOERR_DELETE;
        }
      },

      xAccess(_pVfs, zName, flags, pResOut) {
        const filePath = wasm.cstrToJs(zName);
        let ok = false;
        try {
          if (flags === capi.SQLITE_ACCESS_READWRITE) {
            fs.accessSync(filePath, fs.constants.R_OK | fs.constants.W_OK);
            ok = true;
          } else if (flags === capi.SQLITE_ACCESS_READ) {
            fs.accessSync(filePath, fs.constants.R_OK);
            ok = true;
          } else {
            ok = fs.existsSync(filePath);
          }
        } catch {
          ok = false;
        }
        wasm.poke(pResOut, ok ? 1 : 0, 'i32');
        return capi.SQLITE_OK;
      },

      xFullPathname(_pVfs, zName, nOut, zOut) {
        const raw = wasm.cstrToJs(zName);
        const resolved = path.resolve(raw);
        const bytes = Buffer.from(resolved, 'utf8');
        if (bytes.length + 1 > nOut) return capi.SQLITE_CANTOPEN;
        const heap = wasm.heap8u();
        heap.set(bytes, zOut);
        heap[zOut + bytes.length] = 0;
        return capi.SQLITE_OK;
      },

      xRandomness(_pVfs, nByte, zOut) {
        const buf = crypto.randomBytes(nByte);
        wasm.heap8u().set(buf, zOut);
        return nByte;
      },

      xSleep(_pVfs, microseconds) {
        const requestedMs = Math.max(1, Math.ceil(microseconds / 1000));
        // Cap long fixed SQLite busy-handler backoffs (e.g. 50-100ms) with small
        // randomized jitter so concurrent writer processes avoid synchronized
        // thundering-herd lock retries (#125).
        const actualMs = requestedMs > 15
          ? Math.min(requestedMs, 6 + Math.floor(Math.random() * 14))
          : requestedMs;
        syncSleepMs(actualMs);
        return actualMs * 1000;
      },

      xCurrentTime(_pVfs, prNow) {
        wasm.poke(prNow, Date.now() / 86400000 + 2440587.5, 'double');
        return capi.SQLITE_OK;
      },

      xCurrentTimeInt64(_pVfs, piNow) {
        wasm.poke(piNow, BigInt(Date.now()) + 210866760000000n, 'i64');
        return capi.SQLITE_OK;
      },

      xGetLastError() {
        return 0;
      }
    }
  }
});

const mcRc = capi.sqlite3mc_vfs_create(VFS_BASE_NAME, 1);
if (mcRc !== capi.SQLITE_OK) {
  throw new Error(`[scopekeep] Failed to register SQLite3MultipleCiphers WASM VFS (rc=${mcRc})`);
}

// ============================================================
// BETTER-SQLITE3 COMPATIBLE SYNCHRONOUS WRAPPER
// ============================================================

function normalizeBindValue(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Float32Array) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Buffer.isBuffer(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return value;
}

function normalizeCellValue(val) {
  if (val instanceof Uint8Array && !Buffer.isBuffer(val)) {
    return Buffer.from(val.buffer, val.byteOffset, val.byteLength);
  }
  if (typeof val === 'bigint' && val <= BigInt(Number.MAX_SAFE_INTEGER) && val >= BigInt(Number.MIN_SAFE_INTEGER)) {
    return Number(val);
  }
  return val;
}

function normalizeRowId(value) {
  if (typeof value === 'bigint' && value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER)) {
    return Number(value);
  }
  return value;
}

function buildNamedParamMap(rawStmt) {
  const map = new Map();
  const count = rawStmt.parameterCount || 0;
  for (let i = 1; i <= count; i++) {
    const rawName = rawStmt.getParamName(i);
    if (!rawName) continue;
    const bare = rawName.replace(/^[@:$]/, '');
    for (const key of [rawName, bare]) {
      let indices = map.get(key);
      if (!indices) {
        indices = [];
        map.set(key, indices);
      }
      if (!indices.includes(i)) indices.push(i);
    }
  }
  return map;
}

function bindStatementArgs(rawStmt, namedParamMap, args) {
  rawStmt.reset(true);
  if (args.length === 0) return;

  if (
    args.length === 1 &&
    args[0] &&
    typeof args[0] === 'object' &&
    !Array.isArray(args[0]) &&
    !ArrayBuffer.isView(args[0]) &&
    !Buffer.isBuffer(args[0]) &&
    !(args[0] instanceof Date)
  ) {
    const obj = args[0];
    for (const [k, v] of Object.entries(obj)) {
      const indices = namedParamMap.get(k);
      if (!indices) continue;
      const boundVal = normalizeBindValue(v);
      for (const idx of indices) {
        rawStmt.bind(idx, boundVal);
      }
    }
    return;
  }

  let flatArgs = args;
  if (args.length === 1 && Array.isArray(args[0])) {
    flatArgs = args[0];
  }
  for (let i = 0; i < flatArgs.length; i++) {
    rawStmt.bind(i + 1, normalizeBindValue(flatArgs[i]));
  }
}

function readCurrentRow(rawStmt, columnNames, rawMode, pluckMode) {
  if (pluckMode) {
    return normalizeCellValue(rawStmt.get(0));
  }
  if (rawMode) {
    const arr = new Array(columnNames.length);
    for (let i = 0; i < columnNames.length; i++) {
      arr[i] = normalizeCellValue(rawStmt.get(i));
    }
    return arr;
  }
  const row = {};
  for (let i = 0; i < columnNames.length; i++) {
    row[columnNames[i]] = normalizeCellValue(rawStmt.get(i));
  }
  return row;
}

function wrapWasmStatement(rawDb, rawStmt) {
  let pluckMode = false;
  let rawMode = false;
  const namedParamMap = buildNamedParamMap(rawStmt);
  const columnNames = rawStmt.columnCount > 0 ? rawStmt.getColumnNames() : [];

  const stmt = {
    run(...args) {
      bindStatementArgs(rawStmt, namedParamMap, args);
      try {
        rawStmt.step();
        const changes = Number(rawDb.changes());
        const lastInsertRowid = normalizeRowId(capi.sqlite3_last_insert_rowid(rawDb.pointer));
        return { changes, lastInsertRowid };
      } finally {
        rawStmt.reset(true);
      }
    },

    get(...args) {
      bindStatementArgs(rawStmt, namedParamMap, args);
      try {
        if (!rawStmt.step()) return undefined;
        return readCurrentRow(rawStmt, columnNames, rawMode, pluckMode);
      } finally {
        rawStmt.reset(true);
      }
    },

    all(...args) {
      bindStatementArgs(rawStmt, namedParamMap, args);
      try {
        const rows = [];
        while (rawStmt.step()) {
          rows.push(readCurrentRow(rawStmt, columnNames, rawMode, pluckMode));
        }
        return rows;
      } finally {
        rawStmt.reset(true);
      }
    },

    *iterate(...args) {
      bindStatementArgs(rawStmt, namedParamMap, args);
      try {
        while (rawStmt.step()) {
          yield readCurrentRow(rawStmt, columnNames, rawMode, pluckMode);
        }
      } finally {
        rawStmt.reset(true);
      }
    },

    pluck(toggle = true) {
      pluckMode = Boolean(toggle);
      return stmt;
    },

    raw(toggle = true) {
      rawMode = Boolean(toggle);
      return stmt;
    }
  };

  return stmt;
}

export function wrapWasmDatabase(rawDb) {
  let isOpen = true;
  let txDepth = 0;
  const trackedStatements = new Set();

  const runTransaction = (beginSql, fn) => {
    return (...args) => {
      const depth = txDepth++;
      const savepoint = depth > 0 ? `scopekeep_sp_${depth}` : null;
      rawDb.exec(savepoint ? `SAVEPOINT ${savepoint}` : beginSql);
      try {
        const result = fn(...args);
        rawDb.exec(savepoint ? `RELEASE SAVEPOINT ${savepoint}` : 'COMMIT');
        return result;
      } catch (err) {
        try {
          rawDb.exec(savepoint ? `ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}` : 'ROLLBACK');
        } catch {
          // ignore rollback cleanup errors
        }
        throw err;
      } finally {
        txDepth--;
      }
    };
  };

  const wrapped = {
    driver: 'sqlite-wasm-cipher',
    get open() {
      return isOpen;
    },
    exec(sql) {
      rawDb.exec(sql);
      return wrapped;
    },
    prepare(sql) {
      const rawStmt = rawDb.prepare(sql);
      trackedStatements.add(rawStmt);
      return wrapWasmStatement(rawDb, rawStmt);
    },
    pragma(sql, options = {}) {
      const rawStmt = rawDb.prepare(`PRAGMA ${sql}`);
      try {
        const colNames = rawStmt.columnCount > 0 ? rawStmt.getColumnNames() : [];
        const rows = [];
        while (rawStmt.step()) {
          rows.push(readCurrentRow(rawStmt, colNames, false, false));
        }
        if (options && options.simple) {
          if (rows.length === 0) return undefined;
          return Object.values(rows[0])[0];
        }
        return rows;
      } finally {
        rawStmt.finalize();
      }
    },
    transaction(fn) {
      const deferred = runTransaction('BEGIN', fn);
      deferred.deferred = deferred;
      deferred.immediate = runTransaction('BEGIN IMMEDIATE', fn);
      deferred.exclusive = runTransaction('BEGIN EXCLUSIVE', fn);
      return deferred;
    },
    close() {
      if (isOpen) {
        for (const rawStmt of trackedStatements) {
          try {
            if (rawStmt.pointer) rawStmt.finalize();
          } catch {
            // ignore already-finalized
          }
        }
        trackedStatements.clear();
        rawDb.close();
        isOpen = false;
      }
      return wrapped;
    }
  };

  return wrapped;
}

export function normalizeWasmDbPath(dbPath) {
  if (!dbPath || dbPath === ':memory:') return ':memory:';
  return path.resolve(dbPath);
}

export function openWasmSqlite(dbPath, { readonly = false } = {}) {
  const normalizedPath = normalizeWasmDbPath(dbPath);
  const isMemory = normalizedPath === ':memory:';
  const flags = readonly ? 'r' : 'c';
  const rawDb = isMemory
    ? new sqlite3.oo1.DB(':memory:', 'c')
    : new sqlite3.oo1.DB({
        filename: normalizedPath,
        flags,
        vfs: WASM_CIPHER_VFS_NAME
      });

  const connection = wrapWasmDatabase(rawDb);
  if (!isMemory) {
    try {
      connection.pragma('busy_timeout = 10000');
    } catch {
      // Encrypted DBs may require PRAGMA key before other pragmas; callers re-apply after key
    }
  }
  return {
    connection,
    driver: 'sqlite-wasm-cipher'
  };
}

export function getWasmSqliteInfo() {
  return {
    driver: 'sqlite-wasm-cipher',
    sqliteVersion: sqlite3.version.libVersion,
    vfs: WASM_CIPHER_VFS_NAME
  };
}

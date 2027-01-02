/**
 * scopes.js — Two-Layer Memory Architecture (Global User Layer + Project Layer)
 *             and Opt-In Per-Repo Sealed Mode
 *
 * Default mode is SHARED:
 *   - Project layer (`scope: "project"`): workspace-specific encrypted DB
 *   - Global user layer (`scope: "global"`): user-level encrypted DB at
 *     `<DB_DIR>/global/scopekeep-global.db` with `<DB_DIR>/global/scopekeep.key`
 *
 * Opt-in SEALED mode per repo:
 *   Precedence (highest first):
 *     1. Env `SCOPEKEEP_SEALED=1|0` (alias `PERSYST_SEALED=1|0`)
 *     2. Repo config `<WORKSPACE_ROOT>/.scopekeep.json` (`{ "sealed": true }`)
 *     3. Workspace setting `<DB_DIR>/workspaces/<WORKSPACE_ID>/settings.json` (`{ "sealed": true }`)
 *     4. Default: `shared`
 *
 * In sealed mode, the global DB is NEVER opened or created (no key read, no file handle).
 */

import { createRequire } from 'module';
import { dirname, join } from 'path';
import {
  existsSync,
  readFileSync,
  unlinkSync,
  writeFileSync
} from 'fs';
import { ensurePrivateDir, restrictPrivateFile } from './fs-secure.js';
import { createHash, randomBytes } from 'crypto';
import {
  DB_DIR,
  WORKSPACE_ID,
  WORKSPACE_ROOT,
  accessPair,
  computeWorkspaceId,
  l2DistanceFromBuffers,
  prepareFtsQuery,
  redactSecrets,
  registerCloseHook
} from './database.js';
import {
  openSqliteConnection,
  isPlaintextSqlite,
  isEncryptedSqliteFile,
  configureJournalMode,
  ensureMemoriesVecTable,
  ensureKeyFileAtomic,
  withDatabaseInitLock
} from './sqlite-compat.js';
import { getEnv } from './env.js';
import { isTestRuntime } from './workspace.js';
import { compressFact } from './summarizer.js';
import { EMBED_DIM } from './embeddings.js';
import { evaluateContradictionPair } from './contradiction-detector.js';
import { jaccardDistance, jaccardSimilarity, logInfo } from './text-utils.js';

const require = createRequire(import.meta.url);

export const GLOBAL_WORKSPACE_ID = 'global';

const isTestEnv = isTestRuntime();

// ============================================================
// MODE RESOLUTION (SHARED BY DEFAULT, OPT-IN SEALED)
// ============================================================

function parseBooleanFlag(raw) {
  if (raw === undefined || raw === null) return null;
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === '') return null;
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return null;
}

function readJsonSafe(filePath) {
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function getRepoConfigPath(workspaceRoot = WORKSPACE_ROOT) {
  return join(workspaceRoot, '.scopekeep.json');
}

export function getWorkspaceSettingsPath(workspaceId = WORKSPACE_ID, dbDir = DB_DIR) {
  return join(dbDir, 'workspaces', workspaceId, 'settings.json');
}

/**
 * Resolve effective workspace memory mode (`shared` vs `sealed`) and its source.
 * Precedence:
 *   1. Env `SCOPEKEEP_SEALED` (or deprecated alias `PERSYST_SEALED`)
 *   2. Repo config `<WORKSPACE_ROOT>/.scopekeep.json`
 *   3. Per-workspace setting `<DB_DIR>/workspaces/<WORKSPACE_ID>/settings.json`
 *   4. Default: shared
 */
export function resolveWorkspaceMode({
  workspaceRoot = WORKSPACE_ROOT,
  workspaceId = null,
  dbDir = DB_DIR,
  env = process.env
} = {}) {
  const effectiveWorkspaceId = workspaceId || (
    workspaceRoot === WORKSPACE_ROOT ? WORKSPACE_ID : computeWorkspaceId(workspaceRoot)
  );

  // 1. Environment variable override (highest precedence)
  const primaryEnv = parseBooleanFlag(getEnv('SCOPEKEEP_SEALED', undefined, env));
  if (primaryEnv !== null) {
    const envVar = env.SCOPEKEEP_SEALED !== undefined && String(env.SCOPEKEEP_SEALED).trim() !== ''
      ? 'SCOPEKEEP_SEALED'
      : 'PERSYST_SEALED';
    return {
      mode: primaryEnv ? 'sealed' : 'shared',
      sealed: primaryEnv,
      source: 'env',
      env_var: envVar,
      detail: envVar === 'SCOPEKEEP_SEALED'
        ? `env SCOPEKEEP_SEALED=${primaryEnv ? '1' : '0'}`
        : `env PERSYST_SEALED=${primaryEnv ? '1' : '0'} (deprecated alias for SCOPEKEEP_SEALED)`
    };
  }
  // 2. Repo-committed config file `<WORKSPACE_ROOT>/.scopekeep.json`
  const repoConfigPath = getRepoConfigPath(workspaceRoot);
  const repoConfig = readJsonSafe(repoConfigPath);
  if (repoConfig && typeof repoConfig.sealed === 'boolean') {
    return {
      mode: repoConfig.sealed ? 'sealed' : 'shared',
      sealed: repoConfig.sealed,
      source: 'repo-config',
      path: repoConfigPath,
      detail: `${repoConfigPath} (sealed: ${repoConfig.sealed})`
    };
  }

  // 3. Per-workspace user setting `<DB_DIR>/workspaces/<WORKSPACE_ID>/settings.json`
  const wsSettingsPath = getWorkspaceSettingsPath(effectiveWorkspaceId, dbDir);
  const wsSettings = readJsonSafe(wsSettingsPath);
  if (wsSettings && typeof wsSettings.sealed === 'boolean') {
    return {
      mode: wsSettings.sealed ? 'sealed' : 'shared',
      sealed: wsSettings.sealed,
      source: 'workspace-setting',
      path: wsSettingsPath,
      detail: `${wsSettingsPath} (sealed: ${wsSettings.sealed})`
    };
  }

  // 4. Default: shared
  return {
    mode: 'shared',
    sealed: false,
    source: 'default',
    detail: 'default (shared)'
  };
}

export function isSealed(opts = {}) {
  return resolveWorkspaceMode(opts).sealed;
}

export function assertGlobalAllowed(action = 'access global memory', opts = {}) {
  const modeInfo = resolveWorkspaceMode(opts);
  if (modeInfo.sealed) {
    throw new Error(
      `Workspace is in sealed mode (${modeInfo.detail}); cannot ${action}. ` +
      'Sealed workspaces isolate all reads and writes to the project layer.'
    );
  }
  return modeInfo;
}

export function writeWorkspaceSealedSetting(sealed, {
  workspaceRoot = WORKSPACE_ROOT,
  workspaceId = null,
  dbDir = DB_DIR
} = {}) {
  const effectiveWorkspaceId = workspaceId || computeWorkspaceId(workspaceRoot);
  const settingsPath = getWorkspaceSettingsPath(effectiveWorkspaceId, dbDir);
  const existing = readJsonSafe(settingsPath) || {};

  if (sealed) {
    ensurePrivateDir(dirname(settingsPath));
    const next = { ...existing, sealed: true };
    writeFileSync(settingsPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    return { path: settingsPath, written: true, sealed: true };
  }

  if (!existsSync(settingsPath)) {
    return { path: settingsPath, written: false, sealed: false };
  }

  const next = { ...existing };
  delete next.sealed;
  if (Object.keys(next).length === 0) {
    try { unlinkSync(settingsPath); } catch (_) {}
  } else {
    writeFileSync(settingsPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  }
  return { path: settingsPath, written: true, sealed: false };
}

export function writeRepoSealedConfig(sealed, { workspaceRoot = WORKSPACE_ROOT } = {}) {
  const configPath = getRepoConfigPath(workspaceRoot);
  const existing = readJsonSafe(configPath) || {};
  const next = { ...existing, sealed: Boolean(sealed) };
  writeFileSync(configPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return { path: configPath, sealed: Boolean(sealed) };
}

// ============================================================
// REFERENCE & SCOPE HELPERS
// ============================================================

export function formatMemoryRef(scope, id) {
  return `${scope}:${id}`;
}

export function decorateMemory(row, scope = 'project') {
  if (!row) return null;
  return {
    ...row,
    scope,
    ref: formatMemoryRef(scope, row.id)
  };
}

export function parseMemoryRef(ref, id, scope) {
  if (ref !== undefined && ref !== null && String(ref).trim() !== '') {
    const raw = String(ref).trim();
    const match = raw.match(/^(project|global):(\d+)$/i);
    if (!match) {
      throw new Error(`Invalid memory ref "${raw}". Expected "project:<id>" or "global:<id>".`);
    }
    const parsedScope = match[1].toLowerCase();
    const parsedId = Number(match[2]);
    return { scope: parsedScope, id: parsedId, ref: formatMemoryRef(parsedScope, parsedId) };
  }

  if (id !== undefined && id !== null) {
    const parsedId = Number(id);
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      throw new Error(`Invalid memory id "${id}". Expected a positive integer.`);
    }
    const parsedScope = scope ? String(scope).trim().toLowerCase() : 'project';
    if (parsedScope !== 'project' && parsedScope !== 'global') {
      throw new Error(`Invalid scope "${scope}". Expected "project" or "global".`);
    }
    return { scope: parsedScope, id: parsedId, ref: formatMemoryRef(parsedScope, parsedId) };
  }

  throw new Error('Provide either ref ("project:<id>" or "global:<id>") or numeric id.');
}

export function detectInsightScope(content, explicitScope = null, sealed = false, { inferred = false } = {}) {
  if (explicitScope) {
    const normalized = String(explicitScope).trim().toLowerCase();
    if (normalized !== 'project' && normalized !== 'global') {
      throw new Error(`Invalid scope "${explicitScope}". Expected "project" or "global".`);
    }
    if (normalized === 'global' && sealed) {
      assertGlobalAllowed('write global insights');
    }
    return normalized;
  }

  if (sealed) return 'project';
  // Heuristic extractions from raw conversation_text describe memory kind, not
  // cross-repo sharing authority: keep inferred preferences project-scoped
  // unless explicitly authorized with scope: "global".
  if (inferred) return 'project';
  if (/^\s*preference\s*:/i.test(String(content || ''))) {
    return 'global';
  }
  return 'project';
}

// ============================================================
// GLOBAL DATABASE PATH & LAZY ENCRYPTED STORE
// ============================================================

export function hasExplicitProjectDbOverride(env = process.env) {
  return Boolean(
    getEnv('SCOPEKEEP_DB', undefined, env) ||
    env.SCOPEKEEP_USE_LEGACY_DB === '1'
  );
}

export function getGlobalDatabasePath({ dbDir = DB_DIR, env = process.env } = {}) {
  if (env.SCOPEKEEP_GLOBAL_DB) return env.SCOPEKEEP_GLOBAL_DB;
  if (hasExplicitProjectDbOverride(env)) return null;
  if (isTestEnv && env.SCOPEKEEP_FORCE_DB_ENCRYPTION !== '1') return ':memory:';
  return join(dbDir, 'global', 'scopekeep-global.db');
}

export function isGlobalLayerAvailable(opts = {}) {
  if (isSealed(opts)) return false;
  return getGlobalDatabasePath(opts) !== null;
}

function getGlobalDatabaseKey(dbPath, encryptionEnabled) {
  if (!encryptionEnabled) return null;

  const configured = process.env.SCOPEKEEP_DB_KEY;
  if (configured) {
    if (configured.length < 16) {
      throw new Error('SCOPEKEEP_DB_KEY must contain at least 16 characters.');
    }
    return createHash('sha256').update(configured).digest('hex');
  }

  const keyPath = process.env.SCOPEKEEP_GLOBAL_KEY_FILE ||
    process.env.SCOPEKEEP_DB_KEY_FILE ||
    join(dirname(dbPath), 'scopekeep.key');
  const material = ensureKeyFileAtomic(keyPath, ensurePrivateDir, restrictPrivateFile);
  if (material.length < 32) {
    throw new Error(`ScopeKeep global database key file is invalid: ${keyPath}`);
  }
  return createHash('sha256').update(material).digest('hex');
}

function createGlobalStoreInstance(dbPath) {
  return withDatabaseInitLock(dbPath, () => createGlobalStoreInstanceUnsafe(dbPath));
}

function createGlobalStoreInstanceUnsafe(dbPath) {
  if (dbPath !== ':memory:') {
    ensurePrivateDir(dirname(dbPath));
  }

  const forceEncrypted = process.env.SCOPEKEEP_FORCE_DB_ENCRYPTION === '1';
  const encryptionEnabled = (!isTestEnv || forceEncrypted) &&
    process.env.SCOPEKEEP_DISABLE_DB_ENCRYPTION !== '1' &&
    dbPath !== ':memory:';

  const existingEncryptedFile = isEncryptedSqliteFile(dbPath);
  const explicitEncryptionRequested = Boolean(
    process.env.SCOPEKEEP_DB_KEY ||
    process.env.SCOPEKEEP_GLOBAL_KEY_FILE ||
    process.env.SCOPEKEEP_DB_KEY_FILE ||
    forceEncrypted
  );

  let { connection, driver } = openSqliteConnection(dbPath, {
    requireEncryption: encryptionEnabled || explicitEncryptionRequested || existingEncryptedFile,
    onFallback() {
      logInfo('[scopekeep] Global store using built-in node:sqlite fallback.');
    }
  });

  let actualEncryption = false;
  if (driver !== 'node:sqlite') {
    const key = getGlobalDatabaseKey(dbPath, encryptionEnabled);
    if (key) {
      const plaintext = encryptionEnabled && isPlaintextSqlite(dbPath);
      if (plaintext) {
        try { connection.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
        connection.pragma('journal_mode = DELETE');
        connection.pragma(`rekey='${key}'`);
        connection.close();
        ({ connection } = openSqliteConnection(dbPath, { allowNodeFallback: false }));
      }
      connection.pragma(`key='${key}'`);
      try { connection.pragma('busy_timeout = 10000'); } catch (_) {}
      connection.prepare('SELECT count(*) AS count FROM sqlite_master').get();
      actualEncryption = true;
    }
  }

  const gdb = connection;
  configureJournalMode(gdb, driver, dbPath);
  gdb.pragma('foreign_keys = ON');
  gdb.pragma('secure_delete = ON');
  gdb.pragma('synchronous = NORMAL');
  gdb.pragma('temp_store = MEMORY');

  let vecLoaded = false;
  const requestedVecBackend = (process.env.SCOPEKEEP_VECTOR_BACKEND || '').trim().toLowerCase();
  if (
    driver !== 'sqlite-wasm-cipher' &&
    requestedVecBackend !== 'js' &&
    requestedVecBackend !== 'js-blob'
  ) {
    try {
      const sqliteVec = require('sqlite-vec');
      sqliteVec.load(gdb);
      vecLoaded = true;
    } catch (_) {}
  }
  const vecBackend = vecLoaded ? 'sqlite-vec' : 'js-blob';

  // Schema matches the project workspace schema with workspace_id = 'global'
  gdb.exec(`
    CREATE TABLE IF NOT EXISTS memories (
      id               INTEGER PRIMARY KEY,
      content          TEXT    NOT NULL,
      summary          TEXT    DEFAULT NULL,
      importance_score REAL    DEFAULT 1.0,
      created_at       INTEGER DEFAULT (unixepoch()),
      last_accessed    INTEGER DEFAULT (unixepoch()),
      access_count     INTEGER DEFAULT 0,
      valid_from       INTEGER DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
      valid_until      INTEGER DEFAULT NULL,
      assertion_time   INTEGER DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
      namespace        TEXT    DEFAULT 'shared',
      parent_id        INTEGER DEFAULT NULL,
      hierarchy_level  INTEGER DEFAULT 3,
      workspace_id     TEXT    NOT NULL DEFAULT 'global',
      code_anchors     TEXT    DEFAULT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_global_memories_ws_ns
      ON memories (workspace_id, namespace, valid_until);

    CREATE INDEX IF NOT EXISTS idx_global_memories_ws_content
      ON memories (workspace_id, content, valid_until);

    CREATE TABLE IF NOT EXISTS contradictions (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      old_memory_id     INTEGER NOT NULL,
      new_memory_id     INTEGER NOT NULL,
      resolved_at       INTEGER DEFAULT (unixepoch()),
      resolution_reason TEXT,
      status            TEXT DEFAULT 'superseded'
    );

    CREATE TABLE IF NOT EXISTS provenance (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      memory_id   INTEGER NOT NULL,
      source_type TEXT NOT NULL,
      source_id   TEXT,
      created_at  INTEGER DEFAULT (unixepoch()),
      confidence  REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_stats (
      agent_id              TEXT NOT NULL,
      memories_created      INTEGER DEFAULT 0,
      memories_confirmed    INTEGER DEFAULT 0,
      memories_contradicted INTEGER DEFAULT 0,
      reputation_score      REAL DEFAULT 1.0,
      last_active           INTEGER DEFAULT (unixepoch()),
      domain                TEXT DEFAULT 'general',
      workspace_id          TEXT NOT NULL,
      PRIMARY KEY(workspace_id, agent_id)
    );

    CREATE TABLE IF NOT EXISTS entities (
      id           INTEGER PRIMARY KEY,
      name         TEXT NOT NULL,
      type         TEXT NOT NULL,
      created_at   INTEGER DEFAULT (unixepoch()),
      workspace_id TEXT NOT NULL,
      UNIQUE(workspace_id, name, type)
    );

    CREATE TABLE IF NOT EXISTS edges (
      id           INTEGER PRIMARY KEY,
      source_id    INTEGER NOT NULL,
      target_id    INTEGER NOT NULL,
      relation     TEXT NOT NULL,
      source_type  TEXT NOT NULL,
      target_type  TEXT NOT NULL,
      created_at   INTEGER DEFAULT (unixepoch()),
      workspace_id TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS schema_meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // Idempotent migration for pre-upgrade global DBs (#40, #126)
  const globalMemoryCols = gdb.prepare('PRAGMA table_info(memories)').all();
  if (!globalMemoryCols.some(col => col.name === 'code_anchors')) {
    gdb.exec('ALTER TABLE memories ADD COLUMN code_anchors TEXT DEFAULT NULL');
  }
  gdb.prepare("INSERT OR IGNORE INTO schema_meta (key, value) VALUES ('code_anchors_migrated', '1')").run();
  const globalContradictionCols = gdb.prepare('PRAGMA table_info(contradictions)').all();
  if (!globalContradictionCols.some(col => col.name === 'status')) {
    gdb.exec("ALTER TABLE contradictions ADD COLUMN status TEXT DEFAULT 'superseded'");
  }
  try {
    gdb.exec('CREATE INDEX IF NOT EXISTS idx_global_contradictions_old_memory ON contradictions (old_memory_id)');
  } catch (_) {}

  const currentTokenizer = gdb.prepare("SELECT value FROM schema_meta WHERE key = 'fts_tokenizer'").get();
  if (!currentTokenizer || currentTokenizer.value !== 'porter_unicode61') {
    gdb.exec('DROP TRIGGER IF EXISTS memories_fts_insert');
    gdb.exec('DROP TRIGGER IF EXISTS memories_fts_delete');
    gdb.exec('DROP TRIGGER IF EXISTS memories_fts_update');
    gdb.exec('DROP TABLE IF EXISTS memories_fts');
    gdb.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
        content,
        content='memories',
        content_rowid='id',
        tokenize='porter unicode61 remove_diacritics 2'
      );
      CREATE TRIGGER memories_fts_insert AFTER INSERT ON memories BEGIN
        INSERT INTO memories_fts(rowid, content) VALUES (new.id, new.content);
      END;
      CREATE TRIGGER memories_fts_delete AFTER DELETE ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, content) VALUES ('delete', old.id, old.content);
      END;
      CREATE TRIGGER memories_fts_update AFTER UPDATE OF content ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, content) VALUES ('delete', old.id, old.content);
        INSERT INTO memories_fts(rowid, content) VALUES (new.id, new.content);
      END;
    `);
    gdb.prepare("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('fts_tokenizer', 'porter_unicode61')").run();
  }

  ensureMemoriesVecTable(gdb, vecBackend, EMBED_DIM);

  const G = GLOBAL_WORKSPACE_ID;

  const gStmts = {
    insertMemory: gdb.prepare(`
      INSERT INTO memories (content, summary, importance_score, namespace, parent_id, hierarchy_level, workspace_id, code_anchors)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `),
    insertProvenance: gdb.prepare(`
      INSERT INTO provenance (memory_id, source_type, source_id, confidence) VALUES (?, ?, ?, ?)
    `),
    getProvenance: gdb.prepare('SELECT * FROM provenance WHERE memory_id = ?'),
    insertVec: vecBackend === 'sqlite-vec'
      ? gdb.prepare('INSERT INTO memories_vec (rowid, embedding) VALUES (?, ?)')
      : gdb.prepare('INSERT OR REPLACE INTO memories_vec (rowid, embedding) VALUES (?, ?)'),
    deleteVec: gdb.prepare('DELETE FROM memories_vec WHERE rowid = ?'),
    getVecByRowId: gdb.prepare('SELECT embedding FROM memories_vec WHERE rowid = ?'),
    getByIdNs: gdb.prepare(`
      SELECT * FROM memories
      WHERE id = ? AND workspace_id = ? AND valid_until IS NULL
        AND (namespace = 'shared' OR namespace = ? OR namespace = ?)
    `),
    getAnyById: gdb.prepare('SELECT * FROM memories WHERE id = ? AND workspace_id = ?'),
    findByContentNs: gdb.prepare(`
      SELECT id FROM memories
      WHERE content = ? AND workspace_id = ? AND valid_until IS NULL
        AND (namespace = 'shared' OR namespace = ? OR namespace = ?)
      LIMIT 1
    `),
    boost: gdb.prepare(`
      UPDATE memories
      SET access_count = access_count + 1,
          last_accessed = unixepoch(),
          importance_score = MIN(2.0, importance_score + 0.1)
      WHERE id = ? AND workspace_id = ?
    `),
    deleteMemory: gdb.prepare('DELETE FROM memories WHERE id = ? AND workspace_id = ?'),
    deleteEdgesByMemory: gdb.prepare(`
      DELETE FROM edges
      WHERE workspace_id = ? AND ((source_id = ? AND source_type = 'memory') OR (target_id = ? AND target_type = 'memory'))
    `),
    deleteProvenance: gdb.prepare('DELETE FROM provenance WHERE memory_id = ?'),
    deleteContradictions: gdb.prepare('DELETE FROM contradictions WHERE old_memory_id = ? OR new_memory_id = ?'),
    getRecentNs: gdb.prepare(`
      SELECT * FROM memories
      WHERE workspace_id = ? AND valid_until IS NULL
        AND (namespace = 'shared' OR namespace = ? OR namespace = ?)
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    `),
    getImportantNs: gdb.prepare(`
      SELECT * FROM memories
      WHERE workspace_id = ? AND valid_until IS NULL
        AND (namespace = 'shared' OR namespace = ? OR namespace = ?)
      ORDER BY importance_score DESC, created_at DESC
      LIMIT ?
    `),
    getAsOfNs: gdb.prepare(`
      SELECT * FROM memories
      WHERE workspace_id = ?
        AND (namespace = 'shared' OR namespace = ? OR namespace = ?)
        AND valid_from <= ?
        AND (valid_until IS NULL OR valid_until > ?)
        AND COALESCE(assertion_time, valid_from) <= ?
      ORDER BY valid_from DESC, id DESC
      LIMIT ?
    `),
    searchFts: gdb.prepare(`
      SELECT memories_fts.rowid AS id, rank
      FROM memories_fts
      JOIN memories m ON m.id = memories_fts.rowid
      WHERE memories_fts MATCH ?
        AND m.workspace_id = ?
        AND m.valid_until IS NULL
        AND (m.namespace = 'shared' OR m.namespace = ? OR m.namespace = ?)
      ORDER BY rank
      LIMIT ?
    `),
    searchVec: vecBackend === 'sqlite-vec'
      ? gdb.prepare(`
          SELECT v.rowid, v.distance
          FROM (
            SELECT rowid, distance
            FROM memories_vec
            WHERE embedding MATCH ? AND k = ?
          ) v
          JOIN memories m ON m.id = v.rowid
          WHERE m.workspace_id = ?
            AND m.valid_until IS NULL
            AND (m.namespace = 'shared' OR m.namespace = ? OR m.namespace = ?)
          ORDER BY v.distance ASC
          LIMIT ?
        `)
      : (() => {
          const scanStmt = gdb.prepare(`
            SELECT v.rowid AS rowid, v.embedding AS embedding, m.namespace AS namespace
            FROM memories_vec v
            JOIN memories m ON m.id = v.rowid
            WHERE m.workspace_id = ?
              AND m.valid_until IS NULL
          `);
          const snapshotStmt = gdb.prepare(`
            SELECT COUNT(*) AS cnt, COALESCE(MAX(id), 0) AS max_id
            FROM memories
            WHERE workspace_id = ? AND valid_until IS NULL
          `);
          const vecCountStmt = gdb.prepare('SELECT COUNT(*) AS cnt FROM memories_vec');
          let gVecIndex = null;
          const ensureIndex = (workspaceId) => {
            let dv = 0;
            try { dv = gdb.pragma('data_version', { simple: true }); } catch (_) {}
            const snap = snapshotStmt.get(workspaceId);
            const vSnap = vecCountStmt.get();
            const cnt = Number(snap?.cnt || 0);
            const maxId = Number(snap?.max_id || 0);
            const vecCnt = Number(vSnap?.cnt || 0);
            if (
              gVecIndex &&
              gVecIndex.wsId === workspaceId &&
              gVecIndex.dataVersion === dv &&
              gVecIndex.activeCount === cnt &&
              gVecIndex.maxId === maxId &&
              gVecIndex.vecCount === vecCnt
            ) {
              return gVecIndex.entries;
            }
            const entries = new Map();
            for (const r of scanStmt.all(workspaceId)) {
              const buf = r.embedding;
              if (!buf || buf.byteLength < 4) continue;
              const aligned = Buffer.from(buf);
              const vec = new Float32Array(aligned.buffer, aligned.byteOffset, Math.floor(aligned.byteLength / 4));
              entries.set(Number(r.rowid), {
                rowid: Number(r.rowid),
                namespace: r.namespace || 'shared',
                vec
              });
            }
            gVecIndex = { wsId: workspaceId, dataVersion: dv, activeCount: cnt, maxId, vecCount: vecCnt, entries };
            return entries;
          };
          return {
            _invalidate() { gVecIndex = null; },
            all(queryBuf, _candLimit, workspaceId, first, second, limit) {
              const entries = ensureIndex(workspaceId);
              const topK = Math.max(1, Number(limit) || 10);
              const q = new Float32Array(queryBuf.buffer, queryBuf.byteOffset, Math.floor(queryBuf.byteLength / 4));
              const qLen = q.length;
              if (qLen === 0 || entries.size === 0) return [];
              const top = [];
              let worstDist = Infinity;
              for (const entry of entries.values()) {
                const ns = entry.namespace;
                if (ns !== 'shared' && ns !== first && ns !== second) continue;
                const v = entry.vec;
                const len = qLen < v.length ? qLen : v.length;
                let sum = 0;
                for (let i = 0; i < len; i++) {
                  const d = q[i] - v[i];
                  sum += d * d;
                }
                const dist = Math.sqrt(sum);
                if (top.length < topK) {
                  let pos = top.length;
                  while (pos > 0 && top[pos - 1].distance > dist) pos--;
                  top.splice(pos, 0, { rowid: entry.rowid, distance: dist });
                  if (top.length === topK) worstDist = top[topK - 1].distance;
                } else if (dist < worstDist) {
                  let pos = topK - 1;
                  while (pos > 0 && top[pos - 1].distance > dist) pos--;
                  top.splice(pos, 0, { rowid: entry.rowid, distance: dist });
                  top.length = topK;
                  worstDist = top[topK - 1].distance;
                }
              }
              return top;
            }
          };
        })(),
    archiveMemoryAt: gdb.prepare('UPDATE memories SET valid_until = ? WHERE id = ? AND workspace_id = ?'),
    updateTemporalStart: gdb.prepare('UPDATE memories SET valid_from = ?, assertion_time = ? WHERE id = ? AND workspace_id = ?'),
    insertContradiction: gdb.prepare('INSERT INTO contradictions (old_memory_id, new_memory_id, resolution_reason, status) VALUES (?, ?, ?, ?)'),
    findContradictionPair: gdb.prepare('SELECT id, status FROM contradictions WHERE old_memory_id = ? AND new_memory_id = ? LIMIT 1'),
    updateContradictionStatus: gdb.prepare('UPDATE contradictions SET status = ?, resolution_reason = ?, resolved_at = unixepoch() WHERE id = ?'),
    updateMemoryParentId: gdb.prepare('UPDATE memories SET parent_id = ? WHERE id = ? AND workspace_id = ?'),
    getMemoryParentId: gdb.prepare('SELECT parent_id FROM memories WHERE id = ? AND workspace_id = ?'),
    getMemoryChildren: gdb.prepare('SELECT id FROM memories WHERE parent_id = ? AND workspace_id = ?'),
    getContradictionAncestors: gdb.prepare('SELECT old_memory_id FROM contradictions WHERE new_memory_id = ?'),
    getContradictionDescendants: gdb.prepare('SELECT new_memory_id FROM contradictions WHERE old_memory_id = ?'),
    upsertAgent: gdb.prepare(`
      INSERT INTO agent_stats (agent_id, workspace_id, last_active)
      VALUES (?, ?, unixepoch())
      ON CONFLICT(workspace_id, agent_id) DO UPDATE SET last_active = unixepoch()
    `),
    incrementCreated: gdb.prepare('UPDATE agent_stats SET memories_created = memories_created + 1 WHERE agent_id = ? AND workspace_id = ?'),
    incrementConfirmed: gdb.prepare('UPDATE agent_stats SET memories_confirmed = memories_confirmed + 1 WHERE agent_id = ? AND workspace_id = ?'),
    incrementContradicted: gdb.prepare('UPDATE agent_stats SET memories_contradicted = memories_contradicted + 1 WHERE agent_id = ? AND workspace_id = ?'),
    recalculateReputation: gdb.prepare(`
      UPDATE agent_stats
      SET reputation_score = MAX(0.1, MIN(2.0, 1.0 + (memories_confirmed * 0.05) - (memories_contradicted * 0.15)))
      WHERE agent_id = ? AND workspace_id = ?
    `),
    getReputationScore: gdb.prepare('SELECT reputation_score FROM agent_stats WHERE agent_id = ? AND workspace_id = ?'),
    getAllAgentStats: gdb.prepare('SELECT * FROM agent_stats WHERE workspace_id = ? ORDER BY reputation_score DESC'),
    insertEntity: gdb.prepare('INSERT OR IGNORE INTO entities (name, type, workspace_id) VALUES (?, ?, ?)'),
    getEntityByName: gdb.prepare('SELECT * FROM entities WHERE name = ? COLLATE NOCASE AND workspace_id = ?'),
    getEntityById: gdb.prepare('SELECT * FROM entities WHERE id = ? AND workspace_id = ?'),
    getAllEntities: gdb.prepare('SELECT * FROM entities WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?'),
    insertEdge: gdb.prepare(`
      INSERT INTO edges (source_id, target_id, relation, source_type, target_type, workspace_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
    getEdgesByEntity: gdb.prepare(`
      SELECT * FROM edges
      WHERE workspace_id = ? AND ((source_id = ? AND source_type = 'entity') OR (target_id = ? AND target_type = 'entity'))
    `),
    getContentStats: gdb.prepare(`
      SELECT
        COUNT(*) AS memory_count,
        COALESCE(SUM(LENGTH(content)), 0) AS total_chars,
        COALESCE(AVG(LENGTH(content)), 0) AS avg_chars,
        COALESCE(MAX(LENGTH(content)), 0) AS max_chars,
        COALESCE(MIN(LENGTH(content)), 0) AS min_chars
      FROM memories
      WHERE workspace_id = ? AND valid_until IS NULL
    `)
  };

  function getProvenance(memoryId) {
    const prov = gStmts.getProvenance.get(memoryId) || null;
    if (prov && prov.source_type === 'agent' && prov.source_id) {
      prov.source_id = prov.source_id.toLowerCase();
    }
    return prov;
  }

  function incrementAgentStat(agentId, action) {
    if (!agentId) return;
    const normalized = agentId.toLowerCase();
    if (normalized === 'antigravity-worker' || normalized === 'user-dialogue') return;
    gStmts.upsertAgent.run(normalized, G);
    if (action === 'created') gStmts.incrementCreated.run(normalized, G);
    else if (action === 'confirmed') gStmts.incrementConfirmed.run(normalized, G);
    else if (action === 'contradicted') gStmts.incrementContradicted.run(normalized, G);
    gStmts.recalculateReputation.run(normalized, G);
  }

  function getMemoryById(id, namespace = null) {
    const [first, second] = accessPair(namespace);
    const memory = gStmts.getByIdNs.get(id, G, first, second);
    if (memory) {
      memory.provenance = getProvenance(id);
      return decorateMemory(memory, 'global');
    }
    return null;
  }

  function getMemory(id, namespace = null) {
    const memory = getMemoryById(id, namespace);
    if (memory) {
      gStmts.boost.run(id, G);
    }
    return memory;
  }

  function getAnyMemoryById(id) {
    const memory = gStmts.getAnyById.get(id, G);
    if (memory) {
      memory.provenance = getProvenance(id);
      return decorateMemory(memory, 'global');
    }
    return null;
  }

  function runInTransaction(fn) {
    if (typeof gdb.transaction === 'function') {
      return gdb.transaction(fn)();
    }
    return fn();
  }

  function insertMemory(content, importance = 1.0, provenanceInfo = null, namespace = 'shared', parentId = null, hierarchyLevel = 3, codeAnchors = null) {
    const redactedContent = redactSecrets(content);
    if (redactedContent && redactedContent.length > 10000) {
      throw new Error('Memory content exceeds maximum length of 10000 characters.');
    }
    const summary = compressFact(redactedContent);
    const clampedImportance = Math.max(0.0, Math.min(1.0, Math.round(importance * 10000) / 10000));
    const normalizedNamespace = String(namespace || 'shared').trim().toLowerCase();
    if (normalizedNamespace === 'all') throw new Error('The "all" namespace cannot be stored.');
    const serializedAnchors = typeof codeAnchors === 'string'
      ? codeAnchors
      : (Array.isArray(codeAnchors) && codeAnchors.length > 0 ? JSON.stringify(codeAnchors) : null);
    const source_type = provenanceInfo?.source_type || 'manual';
    let source_id = provenanceInfo?.source_id || null;
    if (source_type === 'agent' && source_id) source_id = source_id.toLowerCase();
    const confidence = provenanceInfo?.confidence !== undefined ? provenanceInfo.confidence : 1.0;

    return runInTransaction(() => {
      const result = gStmts.insertMemory.run(
        redactedContent,
        summary,
        clampedImportance,
        normalizedNamespace,
        parentId,
        hierarchyLevel || 3,
        G,
        serializedAnchors
      );
      const id = Number(result.lastInsertRowid);
      gStmts.insertProvenance.run(id, source_type, source_id, confidence);
      if (source_type === 'agent' && source_id) incrementAgentStat(source_id, 'created');
      return id;
    });
  }

  function insertMemoryWithVector(content, importance = 1.0, provenanceInfo = null, namespace = 'shared', parentId = null, hierarchyLevel = 3, codeAnchors = null, embedding = null) {
    return runInTransaction(() => {
      const id = insertMemory(content, importance, provenanceInfo, namespace, parentId, hierarchyLevel, codeAnchors);
      if (embedding) insertVector(id, embedding);
      return id;
    });
  }

  function insertVector(id, embedding) {
    gStmts.insertVec.run(BigInt(id), Buffer.from(embedding.buffer, embedding.byteOffset, embedding.byteLength));
  }

  function getMemoryByContent(content, namespace = null) {
    const [first, second] = accessPair(namespace);
    const row = gStmts.findByContentNs.get(content, G, first, second);
    return row ? getMemoryById(row.id, namespace) : null;
  }

  function boostMemory(id) {
    gStmts.boost.run(id, G);
  }

  function boostMemoriesBatch(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return;
    const uniqueIds = Array.from(new Set(ids.map(Number).filter(Number.isFinite)));
    if (uniqueIds.length === 0) return;
    if (uniqueIds.length === 1) {
      gStmts.boost.run(uniqueIds[0], G);
      return;
    }
    const placeholders = uniqueIds.map(() => '?').join(',');
    gdb.prepare(`
      UPDATE memories
      SET access_count = access_count + 1,
          importance_score = ROUND(MIN(importance_score + 0.1, 1.0), 4),
          last_accessed = unixepoch()
      WHERE workspace_id = ? AND id IN (${placeholders})
    `).run(G, ...uniqueIds);
  }

  function deleteMemory(id, namespace = null) {
    if (!getMemoryById(id, namespace)) return false;
    gStmts.deleteEdgesByMemory.run(G, id, id);
    try { gStmts.deleteVec.run(BigInt(id)); } catch (_) {}
    try {
      gStmts.deleteProvenance.run(id);
      gStmts.deleteContradictions.run(id, id);
    } catch (_) {}
    const res = gStmts.deleteMemory.run(id, G);
    return res.changes > 0;
  }

  function searchKeyword(query, limit = 10, namespace = null) {
    const ftsQuery = prepareFtsQuery(query);
    if (!ftsQuery) return [];
    const parsedLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 10)));
    const [first, second] = accessPair(namespace);
    try {
      return gStmts.searchFts.all(ftsQuery, G, first, second, parsedLimit);
    } catch {
      return [];
    }
  }

  function searchVector(embedding, limit = 10, namespace = null) {
    const parsedLimit = Math.max(1, Math.floor(limit));
    const [first, second] = accessPair(namespace);
    const vecCount = Number(gdb.prepare('SELECT COUNT(*) AS count FROM memories_vec').get().count);
    const candidateLimit = Math.max(parsedLimit, vecCount);
    if (candidateLimit === 0) return [];
    return gStmts.searchVec.all(
      Buffer.from(embedding.buffer, embedding.byteOffset, embedding.byteLength),
      candidateLimit,
      G,
      first,
      second,
      parsedLimit
    );
  }

  function getRecentMemories(limit = 10, namespace = null) {
    const [first, second] = accessPair(namespace);
    const rows = gStmts.getRecentNs.all(G, first, second, Math.floor(limit));
    return rows.map(r => {
      r.provenance = getProvenance(r.id);
      return decorateMemory(r, 'global');
    });
  }

  function getImportantMemories(limit = 10, namespace = null) {
    const [first, second] = accessPair(namespace);
    const rows = gStmts.getImportantNs.all(G, first, second, Math.floor(limit));
    return rows.map(r => {
      r.provenance = getProvenance(r.id);
      return decorateMemory(r, 'global');
    });
  }

  function getMemoriesAsOf(asOf, limit = 50, namespace = null) {
    const timestamp = Math.trunc(asOf);
    const [first, second] = accessPair(namespace);
    const rows = gStmts.getAsOfNs.all(G, first, second, timestamp, timestamp, timestamp, Math.min(500, Math.floor(limit)));
    return rows.map(r => {
      r.provenance = getProvenance(r.id);
      return decorateMemory(r, 'global');
    });
  }

  function logContradiction(oldMemoryId, newMemoryId, reason = '') {
    const oldMem = getAnyMemoryById(oldMemoryId);
    const newMem = getAnyMemoryById(newMemoryId);
    if (!oldMem || !newMem) throw new Error('Global contradiction links must remain inside the global layer.');
    const boundary = Math.max(Number(newMem.valid_from), Number(oldMem.valid_from) + 1);
    if (boundary !== Number(newMem.valid_from)) {
      gStmts.updateTemporalStart.run(boundary, boundary, newMemoryId, G);
    }
    gStmts.archiveMemoryAt.run(boundary, oldMemoryId, G);
    const existingPair = gStmts.findContradictionPair.get(oldMemoryId, newMemoryId);
    if (existingPair) {
      gStmts.updateContradictionStatus.run('superseded', reason, existingPair.id);
    } else {
      gStmts.insertContradiction.run(oldMemoryId, newMemoryId, reason, 'superseded');
    }
    try {
      const parentId = Math.min(oldMemoryId, newMemoryId);
      const childId = Math.max(oldMemoryId, newMemoryId);
      gStmts.updateMemoryParentId.run(parentId, childId, G);
    } catch (_) {}
  }

  function logPendingContradiction(oldMemoryId, newMemoryId, reason = '', status = 'pending_review') {
    const oldMem = getAnyMemoryById(oldMemoryId);
    const newMem = getAnyMemoryById(newMemoryId);
    if (!oldMem || !newMem) throw new Error('Global contradiction links must remain inside the global layer.');
    const existingPair = gStmts.findContradictionPair.get(oldMemoryId, newMemoryId);
    if (existingPair) {
      if (existingPair.status !== 'superseded') {
        gStmts.updateContradictionStatus.run(status, reason, existingPair.id);
      }
      return;
    }
    gStmts.insertContradiction.run(oldMemoryId, newMemoryId, reason, status);
  }

  function getSupersessionStatusMap(memoryIds) {
    const result = new Map();
    if (!Array.isArray(memoryIds) || memoryIds.length === 0) return result;
    const uniqueIds = Array.from(new Set(memoryIds.map(Number).filter(Number.isFinite)));
    if (uniqueIds.length === 0) return result;

    const placeholders = uniqueIds.map(() => '?').join(',');
    const directRows = gdb.prepare(`
      SELECT c.old_memory_id, c.new_memory_id, COALESCE(c.status, 'superseded') AS status, c.resolution_reason
      FROM contradictions c
      INNER JOIN memories om ON om.id = c.old_memory_id AND om.workspace_id = ?
      INNER JOIN memories nm ON nm.id = c.new_memory_id AND nm.workspace_id = ?
      WHERE c.old_memory_id IN (${placeholders})
        AND COALESCE(c.status, 'superseded') IN ('superseded', 'pending_review')
      ORDER BY c.id DESC
    `).all(G, G, ...uniqueIds);

    if (directRows.length === 0) return result;

    const directByOld = new Map();
    for (const row of directRows) {
      const oldId = Number(row.old_memory_id);
      if (!directByOld.has(oldId)) {
        directByOld.set(oldId, {
          newId: Number(row.new_memory_id),
          status: row.status === 'pending_review' ? 'pending_review' : 'superseded',
          reason: row.resolution_reason || null
        });
      }
    }

    const nextLinkStmt = gdb.prepare(`
      SELECT c.new_memory_id, COALESCE(c.status, 'superseded') AS status
      FROM contradictions c
      INNER JOIN memories nm ON nm.id = c.new_memory_id AND nm.workspace_id = ?
      WHERE c.old_memory_id = ?
        AND COALESCE(c.status, 'superseded') IN ('superseded', 'pending_review')
      ORDER BY c.id DESC
      LIMIT 1
    `);
    const activeCheckStmt = gdb.prepare(
      'SELECT id FROM memories WHERE id = ? AND workspace_id = ? AND valid_until IS NULL'
    );

    for (const [oldId, direct] of directByOld.entries()) {
      let curr = direct.newId;
      const visited = new Set([oldId, curr]);
      let lastActive = activeCheckStmt.get(curr, G) ? curr : null;
      for (let hop = 0; hop < 10; hop++) {
        const next = nextLinkStmt.get(G, curr);
        if (!next) break;
        const nextId = Number(next.new_memory_id);
        if (visited.has(nextId)) break;
        visited.add(nextId);
        curr = nextId;
        if (activeCheckStmt.get(curr, G)) {
          lastActive = curr;
        }
      }
      if (lastActive !== null) {
        result.set(oldId, {
          status: direct.status,
          superseded_by: lastActive,
          direct_superseded_by: direct.newId,
          reason: direct.reason
        });
      }
    }

    return result;
  }

  function getMemoryHistoryChain(memoryId) {
    const versions = new Set();
    const queue = [memoryId];
    while (queue.length > 0) {
      const currentId = queue.shift();
      if (versions.has(currentId)) continue;
      versions.add(currentId);
      const row = gStmts.getMemoryParentId.get(currentId, G);
      if (row && row.parent_id !== null && !versions.has(row.parent_id)) queue.push(row.parent_id);
      for (const child of gStmts.getMemoryChildren.all(currentId, G)) {
        if (!versions.has(child.id)) queue.push(child.id);
      }
      for (const a of gStmts.getContradictionAncestors.all(currentId)) {
        if (!versions.has(a.old_memory_id)) queue.push(a.old_memory_id);
      }
      for (const d of gStmts.getContradictionDescendants.all(currentId)) {
        if (!versions.has(d.new_memory_id)) queue.push(d.new_memory_id);
      }
    }
    const ids = Array.from(versions);
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    const rows = gdb.prepare(`
      SELECT * FROM memories WHERE workspace_id = ? AND id IN (${placeholders}) ORDER BY created_at ASC
    `).all(G, ...ids);
    return rows.map(row => {
      const prov = getProvenance(row.id);
      row.source_type = prov?.source_type || 'manual';
      row.source_id = prov?.source_id || null;
      row.confidence = prov?.confidence ?? 1.0;
      return decorateMemory(row, 'global');
    });
  }

  function searchAllMemoriesFts(queryText, limit = 10) {
    const ftsQuery = prepareFtsQuery(queryText);
    if (!ftsQuery) return [];
    const parsedLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 10)));
    try {
      const [first, second] = accessPair(null);
      return gStmts.searchFts.all(ftsQuery, G, first, second, parsedLimit);
    } catch {
      return [];
    }
  }

  function insertEntity(name, type) {
    const result = gStmts.insertEntity.run(name, type, G);
    if (result.changes === 0) {
      const existing = gStmts.getEntityByName.get(name, G);
      return existing ? existing.id : null;
    }
    return Number(result.lastInsertRowid);
  }

  function getEntityByName(name) {
    const ent = gStmts.getEntityByName.get(name, G) || null;
    return ent ? { ...ent, scope: 'global' } : null;
  }

  function getEntityById(id) {
    const ent = gStmts.getEntityById.get(id, G) || null;
    return ent ? { ...ent, scope: 'global' } : null;
  }

  function getAllEntities(limit = 50) {
    return gStmts.getAllEntities.all(G, limit).map(e => ({ ...e, scope: 'global' }));
  }

  function insertEdge(sourceId, targetId, relation, sourceType, targetType) {
    if (sourceType === 'memory' && !getAnyMemoryById(sourceId)) throw new Error('Source memory is outside the global layer.');
    if (targetType === 'memory' && !getAnyMemoryById(targetId)) throw new Error('Target memory is outside the global layer.');
    if (sourceType === 'entity' && !getEntityById(sourceId)) throw new Error('Source entity is outside the global layer.');
    if (targetType === 'entity' && !getEntityById(targetId)) throw new Error('Target entity is outside the global layer.');
    gStmts.insertEdge.run(sourceId, targetId, relation, sourceType, targetType, G);
  }

  function getMemoriesByEntity(entityId, namespace = null) {
    if (!getEntityById(entityId)) return [];
    const edges = gStmts.getEdgesByEntity.all(G, entityId, entityId);
    const memoryIds = edges.map(e => (e.source_type === 'memory' ? e.source_id : e.target_id));
    return memoryIds.map(id => getMemoryById(id, namespace)).filter(Boolean);
  }

  function getMemoryCounts() {
    const row = gdb.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN valid_until IS NULL THEN 1 ELSE 0 END) AS active,
        SUM(CASE WHEN valid_until IS NOT NULL THEN 1 ELSE 0 END) AS archived
      FROM memories
      WHERE workspace_id = ?
    `).get(G);
    return {
      total: Number(row?.total || 0),
      active: Number(row?.active || 0),
      archived: Number(row?.archived || 0)
    };
  }

  function getContentStats() {
    const row = gStmts.getContentStats.get(G);
    const totalChars = Number(row.total_chars);
    return {
      memory_count: Number(row.memory_count),
      total_chars: totalChars,
      avg_chars: Math.round(Number(row.avg_chars)),
      max_chars: Number(row.max_chars),
      min_chars: Number(row.min_chars),
      raw_tokens_exact: Math.ceil(totalChars / 4)
    };
  }

  function getAllAgentStats() {
    return gStmts.getAllAgentStats.all(G).map(s => ({ ...s, scope: 'global' }));
  }

  function getReputationScore(agentId) {
    const row = gStmts.getReputationScore.get(agentId, G);
    return row ? row.reputation_score : 1.0;
  }

  function getVecByRowId(id) {
    return gStmts.getVecByRowId.get(id) || null;
  }

  function consolidate(namespace = null) {
    if (namespace === 'all') throw new Error('Cross-workspace consolidation is disabled.');
    const [first, second] = accessPair(namespace);
    const activeMemories = gdb.prepare(`
      SELECT * FROM memories
      WHERE workspace_id = ? AND valid_until IS NULL
        AND (namespace = 'shared' OR namespace = ? OR namespace = ?)
    `).all(G, first, second);

    const proposals = [];
    const visited = new Set();
    for (const memory of activeMemories) {
      if (visited.has(memory.id)) continue;
      const vecRow = getVecByRowId(memory.id);
      if (!vecRow) continue;
      const vecFloat = new Float32Array(
        vecRow.embedding.buffer,
        vecRow.embedding.byteOffset,
        Math.floor(vecRow.embedding.byteLength / 4)
      );
      const hits = searchVector(vecFloat, 10, namespace);
      const candidates = [];
      for (const hit of hits) {
        const candId = Number(hit.rowid);
        if (candId === memory.id || visited.has(candId)) continue;
        const similarity = Math.max(0, 1 - (hit.distance * hit.distance) / 2);
        if (similarity <= 0.80) continue;
        const candidate = getMemoryById(candId, namespace);
        if (!candidate) continue;
        const dist = jaccardDistance(memory.content, candidate.content);
        if (dist >= 0.65) continue;
        candidates.push({
          id: candidate.id,
          scope: 'global',
          ref: formatMemoryRef('global', candidate.id),
          content: candidate.content,
          similarity: Math.round(similarity * 10000) / 10000,
          relationship: dist === 0 ? { type: 'duplicate', keep: 'a' } : { type: dist > 0.15 ? 'contradiction' : 'duplicate' }
        });
      }
      if (candidates.length > 0) {
        visited.add(memory.id);
        candidates.forEach(c => visited.add(c.id));
        proposals.push({
          scope: 'global',
          canonical_candidate: {
            id: memory.id,
            scope: 'global',
            ref: formatMemoryRef('global', memory.id),
            content: memory.content
          },
          related_candidates: candidates,
          status: 'review_required'
        });
      }
    }
    return proposals;
  }

  function exportData() {
    const encodeVal = (v) => (Buffer.isBuffer(v) || v instanceof Uint8Array)
      ? { encoding: 'base64', data: Buffer.from(v).toString('base64') }
      : v;
    const encodeRows = (rows) => rows.map(row => Object.fromEntries(
      Object.entries(row).map(([k, v]) => [k, encodeVal(v)])
    ));

    const records = {
      memories: gdb.prepare('SELECT * FROM memories WHERE workspace_id = ? ORDER BY id ASC').all(G),
      provenance: gdb.prepare(`
        SELECT p.* FROM provenance p JOIN memories m ON m.id = p.memory_id WHERE m.workspace_id = ? ORDER BY p.id ASC
      `).all(G),
      contradictions: gdb.prepare(`
        SELECT DISTINCT c.* FROM contradictions c
        LEFT JOIN memories o ON o.id = c.old_memory_id
        LEFT JOIN memories n ON n.id = c.new_memory_id
        WHERE o.workspace_id = ? OR n.workspace_id = ?
        ORDER BY c.id ASC
      `).all(G, G),
      vectors: encodeRows(gdb.prepare(`
        SELECT v.rowid AS memory_id, v.embedding
        FROM memories_vec v JOIN memories m ON m.id = v.rowid
        WHERE m.workspace_id = ? ORDER BY v.rowid ASC
      `).all(G)),
      entities: gdb.prepare('SELECT * FROM entities WHERE workspace_id = ? ORDER BY id ASC').all(G),
      edges: gdb.prepare('SELECT * FROM edges WHERE workspace_id = ? ORDER BY id ASC').all(G),
      agent_stats: gdb.prepare('SELECT * FROM agent_stats WHERE workspace_id = ? ORDER BY agent_id ASC').all(G)
    };
    return {
      scope: 'global',
      workspace_id: G,
      database: dbPath,
      exported_at: new Date().toISOString(),
      records,
      counts: Object.fromEntries(Object.entries(records).map(([k, rows]) => [k, rows.length]))
    };
  }

  function countRecords() {
    const counts = {
      memories: Number(gdb.prepare('SELECT COUNT(*) AS c FROM memories WHERE workspace_id = ?').get(G).c),
      entities: Number(gdb.prepare('SELECT COUNT(*) AS c FROM entities WHERE workspace_id = ?').get(G).c),
      edges: Number(gdb.prepare('SELECT COUNT(*) AS c FROM edges WHERE workspace_id = ?').get(G).c),
      agent_stats: Number(gdb.prepare('SELECT COUNT(*) AS c FROM agent_stats WHERE workspace_id = ?').get(G).c),
      provenance: Number(gdb.prepare('SELECT COUNT(*) AS c FROM provenance p JOIN memories m ON m.id = p.memory_id WHERE m.workspace_id = ?').get(G).c),
      contradictions: Number(gdb.prepare(`
        SELECT COUNT(DISTINCT c.id) AS c FROM contradictions c
        LEFT JOIN memories o ON o.id = c.old_memory_id
        LEFT JOIN memories n ON n.id = c.new_memory_id
        WHERE o.workspace_id = ? OR n.workspace_id = ?
      `).get(G, G).c),
      vectors: Number(gdb.prepare('SELECT COUNT(*) AS c FROM memories_vec v JOIN memories m ON m.id = v.rowid WHERE m.workspace_id = ?').get(G).c)
    };
    return counts;
  }

  function purge({ vacuum = true } = {}) {
    const before = countRecords();
    const ids = gdb.prepare('SELECT id FROM memories WHERE workspace_id = ?').all(G).map(r => r.id);
    gdb.exec('BEGIN IMMEDIATE');
    try {
      for (const id of ids) gStmts.deleteVec.run(BigInt(id));
      gdb.prepare('DELETE FROM contradictions WHERE old_memory_id IN (SELECT id FROM memories WHERE workspace_id = ?) OR new_memory_id IN (SELECT id FROM memories WHERE workspace_id = ?)').run(G, G);
      gdb.prepare('DELETE FROM provenance WHERE memory_id IN (SELECT id FROM memories WHERE workspace_id = ?)').run(G);
      gdb.prepare('DELETE FROM edges WHERE workspace_id = ?').run(G);
      gdb.prepare('DELETE FROM entities WHERE workspace_id = ?').run(G);
      gdb.prepare('DELETE FROM agent_stats WHERE workspace_id = ?').run(G);
      gdb.prepare('DELETE FROM memories WHERE workspace_id = ?').run(G);
      gdb.exec('COMMIT');
    } catch (err) {
      try { gdb.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }

    if (dbPath !== ':memory:') {
      gdb.pragma('wal_checkpoint(TRUNCATE)');
      if (vacuum) gdb.exec('VACUUM');
    }

    const after = countRecords();
    const verified = Object.values(after).every(c => c === 0);
    if (!verified) {
      throw new Error(`Global purge verification failed: ${JSON.stringify(after)}`);
    }
    return {
      scope: 'global',
      workspace_id: G,
      purged_at: new Date().toISOString(),
      secure_delete: gdb.pragma('secure_delete', { simple: true }) === 1,
      wal_checkpointed: dbPath !== ':memory:',
      vacuumed: dbPath !== ':memory:' && vacuum,
      before,
      after,
      verified
    };
  }

  function getDataVersion() {
    try {
      return gdb.pragma('data_version', { simple: true });
    } catch {
      return 0;
    }
  }

  function close() {
    try { gdb.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
    try { gdb.close(); } catch (_) {}
  }

  return {
    db: gdb,
    dbPath,
    driver,
    encryptionEnabled: actualEncryption,
    vecBackend,
    insertMemory,
    insertMemoryWithVector,
    runInTransaction,
    insertVector,
    getMemory,
    getMemoryById,
    getAnyMemoryById,
    getMemoryByContent,
    boostMemory,
    boostMemoriesBatch,
    deleteMemory,
    searchKeyword,
    searchVector,
    getRecentMemories,
    getImportantMemories,
    getMemoriesAsOf,
    getProvenance,
    logContradiction,
    logPendingContradiction,
    getSupersessionStatusMap,
    getMemoryHistoryChain,
    searchAllMemoriesFts,
    insertEntity,
    getEntityByName,
    getEntityById,
    getAllEntities,
    insertEdge,
    getMemoriesByEntity,
    getMemoryCounts,
    getContentStats,
    getAllAgentStats,
    getReputationScore,
    getVecByRowId,
    consolidate,
    exportData,
    purge,
    getDataVersion,
    close
  };
}

let cachedGlobalStore = null;
let cachedGlobalPath = null;

/**
 * Lazily open or return the global user database store.
 * NEVER opens or creates the global DB when the workspace is in sealed mode.
 */
export function getGlobalStore({ createIfMissing = false, opts = {} } = {}) {
  if (isSealed(opts)) {
    return null;
  }
  const dbPath = getGlobalDatabasePath(opts);
  if (!dbPath) {
    return null;
  }

  if (cachedGlobalStore && cachedGlobalPath === dbPath) {
    return cachedGlobalStore;
  }

  if (cachedGlobalStore && cachedGlobalPath !== dbPath) {
    cachedGlobalStore.close();
    cachedGlobalStore = null;
    cachedGlobalPath = null;
  }

  if (!createIfMissing && dbPath !== ':memory:' && !existsSync(dbPath)) {
    return null;
  }

  cachedGlobalStore = createGlobalStoreInstance(dbPath);
  cachedGlobalPath = dbPath;
  return cachedGlobalStore;
}

export function closeGlobalStore() {
  if (cachedGlobalStore) {
    cachedGlobalStore.close();
    cachedGlobalStore = null;
    cachedGlobalPath = null;
  }
}

registerCloseHook(closeGlobalStore);

export function getGlobalStatusSummary(opts = {}) {
  const modeInfo = resolveWorkspaceMode(opts);
  if (modeInfo.sealed) {
    return {
      available: false,
      sealed: true,
      path: null,
      exists: false,
      active: 0,
      archived: 0,
      total: 0
    };
  }
  const dbPath = getGlobalDatabasePath(opts);
  if (!dbPath) {
    return {
      available: false,
      sealed: false,
      disabled_by_db_override: true,
      path: null,
      exists: false,
      active: 0,
      archived: 0,
      total: 0
    };
  }

  const existsOnDisk = dbPath === ':memory:' ? Boolean(cachedGlobalStore) : existsSync(dbPath);
  if (!existsOnDisk) {
    return {
      available: true,
      sealed: false,
      path: dbPath,
      exists: false,
      active: 0,
      archived: 0,
      total: 0
    };
  }

  const store = getGlobalStore({ createIfMissing: false, opts });
  const counts = store ? store.getMemoryCounts() : { active: 0, archived: 0, total: 0 };
  return {
    available: true,
    sealed: false,
    path: dbPath,
    exists: true,
    ...counts
  };
}

export function exportGlobalData(opts = {}) {
  assertGlobalAllowed('export global memory', opts);
  const store = getGlobalStore({ createIfMissing: false, opts });
  if (!store) {
    return {
      scope: 'global',
      workspace_id: GLOBAL_WORKSPACE_ID,
      database: getGlobalDatabasePath(opts),
      exported_at: new Date().toISOString(),
      records: {
        memories: [], provenance: [], contradictions: [],
        vectors: [], entities: [], edges: [], agent_stats: []
      },
      counts: {
        memories: 0, provenance: 0, contradictions: 0,
        vectors: 0, entities: 0, edges: 0, agent_stats: 0
      }
    };
  }
  return store.exportData();
}

export function purgeGlobalData({ vacuum = true, opts = {} } = {}) {
  assertGlobalAllowed('purge global memory', opts);
  const store = getGlobalStore({ createIfMissing: false, opts });
  if (!store) {
    return {
      scope: 'global',
      workspace_id: GLOBAL_WORKSPACE_ID,
      purged_at: new Date().toISOString(),
      secure_delete: true,
      wal_checkpointed: false,
      vacuumed: false,
      before: { memories: 0, entities: 0, edges: 0, agent_stats: 0, provenance: 0, contradictions: 0, vectors: 0 },
      after: { memories: 0, entities: 0, edges: 0, agent_stats: 0, provenance: 0, contradictions: 0, vectors: 0 },
      verified: true
    };
  }
  return store.purge({ vacuum });
}

// ============================================================
// PROJECT-OVER-GLOBAL PRECEDENCE & CROSS-LAYER CONFLICTS
// ============================================================

/**
 * Determine whether a project-layer memory overrides (contradicts or supersedes)
 * a global-layer memory.
 */
export function evaluateLayerConflict(globalContent, projectContent, similarity = null) {
  const exactOrNearDup = jaccardSimilarity(globalContent, projectContent);
  if (exactOrNearDup >= 0.70) {
    return {
      conflicts: true,
      rule: 'project_duplicate_override',
      reason: 'Project memory supersedes matching global memory'
    };
  }

  // Evaluate deterministic contradiction rules without being blocked by slim
  // lightweight-embedding cosine noise; evaluateContradictionPair requires >=30%
  // shared content terms + an explicit conflict signal (polarity, antonym,
  // exclusive family, value substitution, or supersession phrase).
  const evalRes = evaluateContradictionPair(globalContent, projectContent, similarity ?? 1.0, 0.0);
  if (evalRes.contradicts) {
    return {
      conflicts: true,
      rule: evalRes.rule,
      reason: evalRes.reason
    };
  }

  return { conflicts: false, rule: null, reason: null };
}

/**
 * Filter global retrieval hits against project retrieval hits so project always wins
 * on conflict. Overridden global hits are annotated with `overridden_by: "project:<id>"`.
 */
export function applyProjectOverGlobalPrecedence(projectItems, globalItems) {
  if (!globalItems || globalItems.length === 0) {
    return { activeGlobal: [], overriddenGlobal: [] };
  }
  if (!projectItems || projectItems.length === 0) {
    return { activeGlobal: globalItems, overriddenGlobal: [] };
  }

  const activeGlobal = [];
  const overriddenGlobal = [];

  for (const g of globalItems) {
    let overridingProject = null;
    let overrideReason = null;
    for (const p of projectItems) {
      const check = evaluateLayerConflict(g.content, p.content);
      if (check.conflicts) {
        overridingProject = p;
        overrideReason = check.reason;
        break;
      }
    }
    if (overridingProject) {
      overriddenGlobal.push({
        ...g,
        overridden_by: formatMemoryRef('project', overridingProject.id),
        override_reason: overrideReason
      });
    } else {
      activeGlobal.push(g);
    }
  }

  return { activeGlobal, overriddenGlobal };
}

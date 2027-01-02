/**
 * database.js — SQLite Database Setup & CRUD Operations
 * 
 * This file handles everything database-related:
 * - Opens SQLite connection at ~/.persyst/persyst.db
 * - Loads the sqlite-vec extension for vector search
 * - Creates all tables (memories, FTS5 index, vector index)
 * - Runs schema migrations for production-grade bi-temporal model
 * - Exports simple CRUD functions for other modules to use
 * 
 * IMPORTANT: better-sqlite3 is SYNCHRONOUS. No async/await here.
 */

import { createRequire } from 'module';
import {
  openSqliteConnection,
  isPlaintextSqlite,
  isEncryptedSqliteFile,
  configureJournalMode,
  ensureMemoriesVecTable,
  ensureKeyFileAtomic,
  withDatabaseInitLock
} from './sqlite-compat.js';
import { compressFact } from './summarizer.js';
import { dirname, join } from 'path';
import { homedir } from 'os';
import { readFileSync, existsSync, statSync, writeFileSync } from 'fs';
import { ensurePrivateDir, restrictPrivateFile } from './fs-secure.js';
import { createHash, randomBytes } from 'crypto';

const require = createRequire(import.meta.url);

import { logInfo } from './text-utils.js';
import { EMBED_DIM } from './embeddings.js';
import { getScopeKeepDir } from './paths.js';
import { getEnv } from './env.js';
import {
  canonicalizeWorkspaceRoot,
  computeWorkspaceId,
  isTestRuntime,
  resolveWorkspaceId,
  resolveWorkspaceRoot
} from './workspace.js';

export { canonicalizeWorkspaceRoot, computeWorkspaceId };

// ============================================================
// DATABASE LOCATION
// Store in ~/.scopekeep/ (or SCOPEKEEP_DIR / PERSYST_DIR) by default
// ============================================================

export const DB_DIR = getScopeKeepDir();

export const WORKSPACE_ROOT = resolveWorkspaceRoot();
export const WORKSPACE_ID = resolveWorkspaceId(WORKSPACE_ROOT);

export function getWorkspaceDatabasePath(workspaceId = WORKSPACE_ID, { ensureDir = false } = {}) {
  const wsDir = join(DB_DIR, 'workspaces', workspaceId);
  if (ensureDir) ensurePrivateDir(wsDir);
  return join(wsDir, 'scopekeep.db');
}

export function accessNamespaces(namespace = null) {
  if (namespace === 'all') {
    throw new Error('The "all" namespace is disabled. Use an explicit workspace administration flow.');
  }
  const values = new Set(['shared']);
  const configuredProject = getEnv('SCOPEKEEP_PROJECT');
  if (configuredProject) values.add(configuredProject.toLowerCase());
  if (namespace) {
    for (const value of String(namespace).split(',')) {
      const normalized = value.trim().toLowerCase();
      if (normalized && normalized !== 'all') values.add(normalized);
    }
  }
  return Array.from(values);
}

export function accessPair(namespace = null) {
  const values = accessNamespaces(namespace).filter(value => value !== 'shared');
  return [values[0] || 'shared', values[1] || values[0] || 'shared'];
}
const isTestEnv = isTestRuntime();
const forceEncryptedTestDatabase = process.env.SCOPEKEEP_FORCE_DB_ENCRYPTION === '1';

function getActiveDatabasePath() {
  if (isTestEnv && !forceEncryptedTestDatabase) return ':memory:';
  const configuredDb = getEnv('SCOPEKEEP_DB');
  if (configuredDb) return configuredDb;

  // ScopeKeep 3 uses a physically separate database per canonical workspace.
  // Legacy shared databases remain available only through explicit migration opt-in.
  if (process.env.SCOPEKEEP_USE_LEGACY_DB !== '1') {
    return getWorkspaceDatabasePath(WORKSPACE_ID, { ensureDir: false });
  }

  const scopekeepPath = join(DB_DIR, 'scopekeep.db');
  const legacyScopekeepPersystPath = join(DB_DIR, 'persyst.db');
  const legacyPersystPath = join(homedir(), '.persyst', 'persyst.db');

  if (existsSync(legacyPersystPath)) {
    try {
      const legacyStat = statSync(legacyPersystPath);
      if (legacyStat.size > 0) {
        if (!existsSync(scopekeepPath)) {
          return legacyPersystPath;
        }
        const scopeStat = statSync(scopekeepPath);
        if (legacyStat.size > scopeStat.size) {
          return legacyPersystPath;
        }
      }
    } catch (_) {}
  }
  if (existsSync(legacyScopekeepPersystPath)) {
    return legacyScopekeepPersystPath;
  }
  return scopekeepPath;
}

export const ACTIVE_DATABASE_PATH = getActiveDatabasePath();
const DB_PATH = ACTIVE_DATABASE_PATH;

const DATABASE_ENCRYPTION_ENABLED = (!isTestEnv || forceEncryptedTestDatabase) &&
  process.env.SCOPEKEEP_DISABLE_DB_ENCRYPTION !== '1' &&
  DB_PATH !== ':memory:';

function getDatabaseKey() {
  if (!DATABASE_ENCRYPTION_ENABLED) return null;

  const configured = process.env.SCOPEKEEP_DB_KEY;
  if (configured) {
    if (configured.length < 16) {
      throw new Error('SCOPEKEEP_DB_KEY must contain at least 16 characters.');
    }
    return createHash('sha256').update(configured).digest('hex');
  }

  const keyPath = process.env.SCOPEKEEP_DB_KEY_FILE || join(dirname(DB_PATH === ':memory:' ? join(DB_DIR, 'scopekeep.db') : DB_PATH), 'scopekeep.key');
  const material = ensureKeyFileAtomic(keyPath, ensurePrivateDir, restrictPrivateFile);
  if (material.length < 32) {
    throw new Error(`ScopeKeep database key file is invalid: ${keyPath}`);
  }
  return createHash('sha256').update(material).digest('hex');
}

function openDatabase(path) {
  const explicitEncryptionRequested = Boolean(
    process.env.SCOPEKEEP_DB_KEY ||
    process.env.SCOPEKEEP_DB_KEY_FILE ||
    forceEncryptedTestDatabase
  );
  const existingEncryptedFile = isEncryptedSqliteFile(path);
  const requireEncryption = DATABASE_ENCRYPTION_ENABLED || explicitEncryptionRequested || existingEncryptedFile;

  let fallbackReason = null;
  let { connection, driver } = openSqliteConnection(path, {
    requireEncryption,
    onFallback(err) {
      fallbackReason = err?.message || String(err);
      logInfo(
        `[scopekeep] Native SQLite addon ABI mismatch for Node ${process.version}; ` +
        'using built-in node:sqlite fallback (encryption at rest disabled until native addon is rebuilt).'
      );
    }
  });

  if (driver === 'node:sqlite') {
    return { connection, driver, encryptionEnabled: false, fallbackReason };
  }

  const key = getDatabaseKey();
  const plaintext = DATABASE_ENCRYPTION_ENABLED && isPlaintextSqlite(path);

  if (!key) return { connection, driver, encryptionEnabled: false, fallbackReason: null };

  if (plaintext) {
    try { connection.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
    connection.pragma('journal_mode = DELETE');
    connection.pragma(`rekey='${key}'`);
    connection.close();
    ({ connection } = openSqliteConnection(path, { allowNodeFallback: false }));
    logInfo('[scopekeep] Existing workspace database encrypted at rest.');
  }

  connection.pragma(`key='${key}'`);
  try { connection.pragma('busy_timeout = 10000'); } catch (_) {}
  connection.prepare('SELECT count(*) AS count FROM sqlite_master').get();
  return { connection, driver, encryptionEnabled: true, fallbackReason: null };
}

// ============================================================
// INITIALIZE CONNECTION (lazy — importing this module must not open SQLite)
// ============================================================

let dbInstance = null;
let stmtsInstance = null;
let databaseInitialized = false;
let databaseClosed = false;

export let ACTIVE_SQLITE_DRIVER = null;
export let DATABASE_ENCRYPTION_STATUS = Object.freeze({
  enabled: false,
  driver: null,
  key_source: 'none'
});
export let VECTOR_BACKEND = 'js-blob';

export function l2DistanceFromBuffers(bufA, bufB) {
  if (!bufA || !bufB) return Number.POSITIVE_INFINITY;
  const a = new Float32Array(bufA.buffer, bufA.byteOffset, Math.floor(bufA.byteLength / 4));
  const b = new Float32Array(bufB.buffer, bufB.byteOffset, Math.floor(bufB.byteLength / 4));
  const len = Math.min(a.length, b.length);
  if (len === 0) return Number.POSITIVE_INFINITY;
  let sum = 0;
  for (let i = 0; i < len; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

function ensureDatabaseOpen() {
  if (databaseInitialized) return dbInstance;
  databaseClosed = false;
  initializeDatabase();
  return dbInstance;
}

/**
 * Eagerly open and verify the project SQLite database during MCP server startup
 * so native-addon ABI mismatches fail fast before advertising MCP tools (#82).
 */
export function verifyDatabaseStartup() {
  return ensureDatabaseOpen();
}

const db = new Proxy({}, {
  get(_target, prop) {
    const connection = ensureDatabaseOpen();
    const value = connection[prop];
    return typeof value === 'function' ? value.bind(connection) : value;
  }
});

export const stmts = new Proxy({}, {
  get(_target, prop) {
    ensureDatabaseOpen();
    return stmtsInstance[prop];
  }
});

let databaseInitializing = false;
const CURRENT_SCHEMA_VERSION = 'alpha5_v1';

// In-memory vector index for the portable js-blob backend (#125).
// Synchronized via (data_version, active_count, max_id, vec_count) so external
// writes and raw SQL mutations in tests are always detected immediately.
let vectorIndexState = null;

function resetVectorIndex() {
  vectorIndexState = null;
}

function canFastOpenExistingDatabase() {
  if (DB_PATH === ':memory:') return false;
  try {
    if (!existsSync(DB_PATH) || statSync(DB_PATH).size === 0) return false;
    if (DATABASE_ENCRYPTION_ENABLED && isPlaintextSqlite(DB_PATH)) return false;
    if (!DATABASE_ENCRYPTION_ENABLED) return true;
    if (process.env.SCOPEKEEP_DB_KEY) return true;
    const keyPath = process.env.SCOPEKEEP_DB_KEY_FILE || join(dirname(DB_PATH), 'scopekeep.key');
    return existsSync(keyPath);
  } catch {
    return false;
  }
}

function initializeDatabase() {
  if (databaseInitialized) return;
  if (databaseInitializing) {
    throw new Error('ScopeKeep database initialization is already in progress.');
  }
  databaseInitializing = true;
  try {
    // Fast path (#125): when an already-initialized DB and key exist on disk,
    // open without acquiring the heavyweight .init.lock so concurrent readers/writers
    // do not serialize on startup DDL. If schema migration is needed, fall back
    // cleanly into withDatabaseInitLock (#98).
    if (canFastOpenExistingDatabase()) {
      const fastOk = initializeDatabaseUnsafe({ fastPathOnly: true });
      if (fastOk) return;
      try { dbInstance?.close(); } catch (_) {}
      dbInstance = null;
      stmtsInstance = null;
      databaseInitialized = false;
      resetVectorIndex();
    }
    withDatabaseInitLock(DB_PATH, () => {
      initializeDatabaseUnsafe({ fastPathOnly: false });
    });
  } catch (err) {
    try { dbInstance?.close(); } catch (_) {}
    dbInstance = null;
    stmtsInstance = null;
    databaseInitialized = false;
    resetVectorIndex();
    throw err;
  } finally {
    databaseInitializing = false;
  }
}

function initializeDatabaseUnsafe({ fastPathOnly = false } = {}) {
  if (DB_PATH !== ':memory:') {
    ensurePrivateDir(dirname(DB_PATH));
  } else if (!isTestEnv || forceEncryptedTestDatabase) {
    ensurePrivateDir(DB_DIR);
  }

const openedDb = openDatabase(DB_PATH);
dbInstance = openedDb.connection;
const db = dbInstance;
ACTIVE_SQLITE_DRIVER = openedDb.driver;

DATABASE_ENCRYPTION_STATUS = Object.freeze({
  enabled: openedDb.encryptionEnabled,
  driver: openedDb.driver,
  key_source: openedDb.encryptionEnabled
    ? (process.env.SCOPEKEEP_DB_KEY ? 'environment' :
      (process.env.SCOPEKEEP_DB_KEY_FILE ? 'configured-file' : 'workspace-key-file'))
    : 'none',
  ...(openedDb.fallbackReason ? { fallback_reason: 'native-abi-mismatch' } : {})
});
if (DB_PATH !== ':memory:' && existsSync(DB_PATH)) {
  restrictPrivateFile(DB_PATH);
}
if (!fastPathOnly) {
  configureJournalMode(db, ACTIVE_SQLITE_DRIVER, DB_PATH);
} else if (ACTIVE_SQLITE_DRIVER === 'sqlite-wasm-cipher') {
  db.pragma('busy_timeout = 10000');
}
db.pragma('foreign_keys = ON');    // Enforce referential integrity
db.pragma('secure_delete = ON');   // Overwrite deleted content before pages are reused
if (ACTIVE_SQLITE_DRIVER !== 'sqlite-wasm-cipher') {
  db.pragma('mmap_size = 268435456'); // 256MB memory-mapped I/O for native builds
}
db.pragma('synchronous = NORMAL');  // Balanced durability & throughput
db.pragma('temp_store = MEMORY');   // Keep temp tables in memory
db.pragma('cache_size = -64000');   // 64MB cache size

// Default to pure-JS BLOB vector search on sqlite-wasm-cipher (ABI-independent, <5ms
// for 500x384d embeddings). Optional sqlite-vec is only attempted on native/node drivers.
const requestedVecBackend = (process.env.SCOPEKEEP_VECTOR_BACKEND || '').trim().toLowerCase();
let sqliteVecLoaded = false;
if (
  ACTIVE_SQLITE_DRIVER !== 'sqlite-wasm-cipher' &&
  requestedVecBackend !== 'js' &&
  requestedVecBackend !== 'js-blob'
) {
  try {
    const sqliteVec = require('sqlite-vec');
    sqliteVec.load(db);
    sqliteVecLoaded = true;
  } catch (err) {
    logInfo(
      `[scopekeep] sqlite-vec extension unavailable on ${process.platform}/${process.arch} ` +
      `(${err?.message || err}); using portable JS vector backend.`
    );
  }
}
VECTOR_BACKEND = sqliteVecLoaded ? 'sqlite-vec' : 'js-blob';

let schemaUpToDate = false;
try {
  const row = db.prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'").get();
  if (row && row.value === CURRENT_SCHEMA_VERSION) {
    const vecInfo = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'memories_vec'").get();
    const isVec0 = Boolean(vecInfo && /using\s+vec0/i.test(vecInfo.sql || ''));
    if ((VECTOR_BACKEND === 'sqlite-vec') === isVec0) {
      schemaUpToDate = true;
    }
  }
} catch (_) {
  schemaUpToDate = false;
}

if (fastPathOnly && !schemaUpToDate) {
  return false;
}

if (!schemaUpToDate) {

logInfo(`[scopekeep] Database: ${DB_PATH} (driver: ${ACTIVE_SQLITE_DRIVER}, vectors: ${VECTOR_BACKEND})`);
logInfo(`[scopekeep] Workspace boundary: ${WORKSPACE_ID}`);

// ============================================================
// CREATE TABLES & SCHEMA MIGRATIONS
// ============================================================

// --- Main memories table ---
db.exec(`
  CREATE TABLE IF NOT EXISTS memories (
    id              INTEGER PRIMARY KEY,
    content         TEXT    NOT NULL,
    importance_score REAL   DEFAULT 1.0,
    created_at      INTEGER DEFAULT (unixepoch()),
    last_accessed   INTEGER DEFAULT (unixepoch()),
    access_count    INTEGER DEFAULT 0,
    valid_from      INTEGER DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
    valid_until     INTEGER DEFAULT NULL,
    assertion_time  INTEGER DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
    code_anchors    TEXT    DEFAULT NULL
  )
`);

// --- Migrations for bi-temporal validity on existing tables ---
function columnExists(table, name) {
  const info = db.prepare(`PRAGMA table_info(${table})`).all();
  return info.some(col => col.name === name);
}

if (!columnExists('memories', 'valid_from')) {
  // SQLite only permits constant defaults in ALTER TABLE ADD COLUMN.
  db.exec('ALTER TABLE memories ADD COLUMN valid_from INTEGER DEFAULT NULL');
  db.exec("UPDATE memories SET valid_from = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE valid_from IS NULL");
}

if (!columnExists('memories', 'valid_until')) {
  db.exec('ALTER TABLE memories ADD COLUMN valid_until INTEGER DEFAULT NULL');
}

if (!columnExists('memories', 'assertion_time')) {
  db.exec('ALTER TABLE memories ADD COLUMN assertion_time INTEGER DEFAULT NULL');
  db.exec("UPDATE memories SET assertion_time = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE assertion_time IS NULL");
}

// ScopeKeep 3.0 uses millisecond precision so rapid consecutive updates have
// an unambiguous validity boundary. Older databases stored these fields in
// Unix seconds; migrate only values that are clearly second-based.
db.exec(`
  UPDATE memories SET valid_from = valid_from * 1000
  WHERE valid_from IS NOT NULL AND valid_from < 100000000000;
  UPDATE memories SET valid_until = valid_until * 1000
  WHERE valid_until IS NOT NULL AND valid_until < 100000000000;
  UPDATE memories SET assertion_time = assertion_time * 1000
  WHERE assertion_time IS NOT NULL AND assertion_time < 100000000000;
`);

if (!columnExists('memories', 'summary')) {
  db.exec('ALTER TABLE memories ADD COLUMN summary TEXT DEFAULT NULL');
}

if (!columnExists('memories', 'parent_id')) {
  db.exec('ALTER TABLE memories ADD COLUMN parent_id INTEGER DEFAULT NULL');
}

if (!columnExists('memories', 'hierarchy_level')) {
  db.exec('ALTER TABLE memories ADD COLUMN hierarchy_level INTEGER DEFAULT 3');
}

// --- Migration: add namespace column for per-agent isolation ---
if (!columnExists('memories', 'namespace')) {
  db.exec("ALTER TABLE memories ADD COLUMN namespace TEXT DEFAULT 'shared'");
}

if (!columnExists('memories', 'workspace_id')) {
  db.exec("ALTER TABLE memories ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'legacy-unscoped'");
  logInfo('[scopekeep] Existing unscoped memories were quarantined as legacy-unscoped.');
}

// --- Migration: add parent_id column for history tracing ---
if (!columnExists('memories', 'parent_id')) {
  db.exec('ALTER TABLE memories ADD COLUMN parent_id INTEGER DEFAULT NULL');
}

// --- Migration: add nullable code_anchors JSON column (#40) ---
if (!columnExists('memories', 'code_anchors')) {
  db.exec('ALTER TABLE memories ADD COLUMN code_anchors TEXT DEFAULT NULL');
}

// --- Index on namespace & content for fast filtered/dedup queries ---
try {
  db.exec('CREATE INDEX IF NOT EXISTS idx_memories_workspace_namespace ON memories (workspace_id, namespace, valid_until)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_memories_ws_content ON memories (workspace_id, content, valid_until)');
} catch (e) { /* Index already exists */ }

// --- Contradictions table ---
db.exec(`
  CREATE TABLE IF NOT EXISTS contradictions (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    old_memory_id     INTEGER NOT NULL,
    new_memory_id     INTEGER NOT NULL,
    resolved_at       INTEGER DEFAULT (unixepoch()),
    resolution_reason TEXT,
    status            TEXT DEFAULT 'superseded'
  )
`);

if (!columnExists('contradictions', 'status')) {
  db.exec("ALTER TABLE contradictions ADD COLUMN status TEXT DEFAULT 'superseded'");
}
try {
  db.exec('CREATE INDEX IF NOT EXISTS idx_contradictions_old_memory ON contradictions (old_memory_id)');
} catch (e) { /* Index already exists */ }

// --- Provenance table ---
db.exec(`
  CREATE TABLE IF NOT EXISTS provenance (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    memory_id   INTEGER NOT NULL,
    source_type TEXT NOT NULL, -- agent | git | manual | api
    source_id   TEXT,          -- agent name or git hash
    created_at  INTEGER DEFAULT (unixepoch()),
    confidence  REAL NOT NULL
  )
`);

// --- Agent Stats table ---
db.exec(`
  CREATE TABLE IF NOT EXISTS agent_stats (
    agent_id              TEXT NOT NULL,
    memories_created      INTEGER DEFAULT 0,
    memories_confirmed    INTEGER DEFAULT 0,
    memories_contradicted INTEGER DEFAULT 0,
    reputation_score      REAL DEFAULT 1.0,
    last_active           INTEGER DEFAULT (unixepoch()),
    workspace_id          TEXT NOT NULL,
    PRIMARY KEY(workspace_id, agent_id)
  )
`);

if (!columnExists('agent_stats', 'workspace_id')) {
  db.exec(`
    ALTER TABLE agent_stats RENAME TO agent_stats_legacy;
    CREATE TABLE agent_stats (
      agent_id TEXT NOT NULL,
      memories_created INTEGER DEFAULT 0,
      memories_confirmed INTEGER DEFAULT 0,
      memories_contradicted INTEGER DEFAULT 0,
      reputation_score REAL DEFAULT 1.0,
      last_active INTEGER DEFAULT (unixepoch()),
      domain TEXT DEFAULT 'general',
      workspace_id TEXT NOT NULL,
      PRIMARY KEY(workspace_id, agent_id)
    );
    INSERT INTO agent_stats (
      agent_id, memories_created, memories_confirmed, memories_contradicted,
      reputation_score, last_active, domain, workspace_id
    ) SELECT agent_id, memories_created, memories_confirmed, memories_contradicted,
      reputation_score, last_active, COALESCE(domain, 'general'), 'legacy-unscoped'
      FROM agent_stats_legacy;
    DROP TABLE agent_stats_legacy;
  `);
}

// --- Migration: add domain column to agent_stats ---
try {
  db.exec('ALTER TABLE agent_stats ADD COLUMN domain TEXT DEFAULT "general"');
} catch (e) { /* Column already exists */ }

// --- Attestations table ---
db.exec(`
  CREATE TABLE IF NOT EXISTS attestations (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    attestation_id     TEXT NOT NULL UNIQUE,
    query              TEXT NOT NULL,
    timestamp          TEXT NOT NULL,
    memories_retrieved TEXT NOT NULL,
    agent_id           TEXT,
    session_id         TEXT,
    signature          TEXT NOT NULL,
    previous_hash      TEXT,
    hash               TEXT NOT NULL,
    workspace_id       TEXT NOT NULL
  )
`);

if (!columnExists('attestations', 'workspace_id')) {
  db.exec("ALTER TABLE attestations ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'legacy-unscoped'");
}

if (!columnExists('attestations', 'workspace_mode')) {
  db.exec('ALTER TABLE attestations ADD COLUMN workspace_mode TEXT DEFAULT NULL');
}

// --- Token & ROI telemetry table (tracks real per-call token economics per workspace) ---
db.exec(`
  CREATE TABLE IF NOT EXISTS token_metrics (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id       TEXT NOT NULL,
    tool               TEXT NOT NULL,
    agent_id           TEXT,
    baseline_tokens    INTEGER NOT NULL DEFAULT 0,
    delivered_tokens   INTEGER NOT NULL DEFAULT 0,
    saved_tokens       INTEGER NOT NULL DEFAULT 0,
    wire_saved_tokens  INTEGER NOT NULL DEFAULT 0,
    memories_total     INTEGER NOT NULL DEFAULT 0,
    memories_delivered INTEGER NOT NULL DEFAULT 0,
    stale_filtered     INTEGER NOT NULL DEFAULT 0,
    duplicates_avoided INTEGER NOT NULL DEFAULT 0,
    created_at         INTEGER NOT NULL
  )
`);
db.exec('CREATE INDEX IF NOT EXISTS idx_token_metrics_ws_time ON token_metrics (workspace_id, created_at DESC)');

// --- Schema version table (tracks migrations) ---
db.exec(`
  CREATE TABLE IF NOT EXISTS schema_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )
`);

// --- Migration: enable porter stemming in FTS5 tokenizer ---
const currentTokenizer = db.prepare("SELECT value FROM schema_meta WHERE key = 'fts_tokenizer'").get();
if (!currentTokenizer || currentTokenizer.value !== 'porter_unicode61') {
  logInfo('[scopekeep] Migrating FTS5 tokenizer to porter + unicode61...');
  db.exec('DROP TRIGGER IF EXISTS memories_fts_insert');
  db.exec('DROP TRIGGER IF EXISTS memories_fts_delete');
  db.exec('DROP TRIGGER IF EXISTS memories_fts_update');
  db.exec('DROP TABLE IF EXISTS memories_fts');

  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
      content,
      content='memories',
      content_rowid='id',
      tokenize='porter unicode61 remove_diacritics 2'
    )
  `);

  db.exec(`
    CREATE TRIGGER memories_fts_insert AFTER INSERT ON memories
    BEGIN
      INSERT INTO memories_fts(rowid, content) VALUES (new.id, new.content);
    END
  `);
  db.exec(`
    CREATE TRIGGER memories_fts_delete AFTER DELETE ON memories
    BEGIN
      INSERT INTO memories_fts(memories_fts, rowid, content)
      VALUES ('delete', old.id, old.content);
    END
  `);
  db.exec(`
    CREATE TRIGGER memories_fts_update AFTER UPDATE OF content ON memories
    BEGIN
      INSERT INTO memories_fts(memories_fts, rowid, content)
      VALUES ('delete', old.id, old.content);
      INSERT INTO memories_fts(rowid, content)
      VALUES (new.id, new.content);
    END
  `);

  try {
    db.exec("INSERT INTO memories_fts(rowid, content) SELECT id, content FROM memories WHERE valid_until IS NULL");
    logInfo('[scopekeep] FTS5 index rebuilt with porter stemming.');
  } catch (e) {
    console.error('[scopekeep] FTS5 rebuild error:', e.message);
  }

  db.prepare("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('fts_tokenizer', 'porter_unicode61')").run();
}

db.prepare("INSERT OR IGNORE INTO schema_meta (key, value) VALUES ('code_anchors_migrated', '1')").run();

// --- Vector table for semantic search (384-dim embeddings) ---
const vecMigration = ensureMemoriesVecTable(db, VECTOR_BACKEND, EMBED_DIM);
if (vecMigration.recreated) {
  logInfo(
    `[scopekeep] Initialized vector table (${VECTOR_BACKEND}, dim=${EMBED_DIM}` +
    `${vecMigration.migratedFromVec0 ? `, migrated from legacy vec0 with ${vecMigration.preservedVectors} vector(s) preserved` : ''}).`
  );
}

// --- Knowledge Graph: entities + edges ---
db.exec(`
  CREATE TABLE IF NOT EXISTS entities (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    type       TEXT NOT NULL,
    created_at INTEGER DEFAULT (unixepoch()),
    workspace_id TEXT NOT NULL,
    UNIQUE(workspace_id, name, type)
  )
`);

if (!columnExists('entities', 'workspace_id')) {
  db.exec(`
    ALTER TABLE entities RENAME TO entities_legacy;
    CREATE TABLE entities (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      created_at INTEGER DEFAULT (unixepoch()),
      workspace_id TEXT NOT NULL,
      UNIQUE(workspace_id, name, type)
    );
    INSERT INTO entities (id, name, type, created_at, workspace_id)
      SELECT id, name, type, created_at, 'legacy-unscoped' FROM entities_legacy;
    DROP TABLE entities_legacy;
  `);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS edges (
    id          INTEGER PRIMARY KEY,
    source_id   INTEGER NOT NULL,
    target_id   INTEGER NOT NULL,
    relation    TEXT NOT NULL,
    source_type TEXT NOT NULL,
    target_type TEXT NOT NULL,
    created_at  INTEGER DEFAULT (unixepoch()),
    workspace_id TEXT NOT NULL
  )
`);

if (!columnExists('edges', 'workspace_id')) {
  db.exec("ALTER TABLE edges ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'legacy-unscoped'");
}

db.exec(`
  CREATE TABLE IF NOT EXISTS watched_files (
    file_path     TEXT NOT NULL,
    last_position INTEGER NOT NULL,
    updated_at    INTEGER DEFAULT (unixepoch()),
    workspace_id  TEXT NOT NULL,
    PRIMARY KEY(workspace_id, file_path)
  )
`);

if (!columnExists('watched_files', 'workspace_id')) {
  db.exec(`
    ALTER TABLE watched_files RENAME TO watched_files_legacy;
    CREATE TABLE watched_files (
      file_path TEXT NOT NULL,
      last_position INTEGER NOT NULL,
      updated_at INTEGER DEFAULT (unixepoch()),
      workspace_id TEXT NOT NULL,
      PRIMARY KEY(workspace_id, file_path)
    );
    INSERT INTO watched_files (file_path, last_position, updated_at, workspace_id)
      SELECT file_path, last_position, updated_at, 'legacy-unscoped' FROM watched_files_legacy;
    DROP TABLE watched_files_legacy;
  `);
}

db.prepare("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('schema_version', ?)").run(CURRENT_SCHEMA_VERSION);
} // end if (!schemaUpToDate)

logInfo('[scopekeep] Schema initialized ✓');

// ============================================================
// PREPARED STATEMENTS
// Pre-compile SQL for performance. better-sqlite3 is synchronous.
// ============================================================

stmtsInstance = {
  // -- Insert --
  insertMemory: db.prepare(
    'INSERT INTO memories (content, summary, importance_score, namespace, parent_id, hierarchy_level, workspace_id, code_anchors) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ),
  insertVec: db.prepare(
    'INSERT OR REPLACE INTO memories_vec (rowid, embedding) VALUES (?, ?)'
  ),
  insertProvenance: db.prepare(
    'INSERT INTO provenance (memory_id, source_type, source_id, confidence) VALUES (?, ?, ?, ?)'
  ),
  insertContradiction: db.prepare(
    'INSERT INTO contradictions (old_memory_id, new_memory_id, resolution_reason, status) VALUES (?, ?, ?, ?)'
  ),
  findContradictionPair: db.prepare(
    'SELECT id, status FROM contradictions WHERE old_memory_id = ? AND new_memory_id = ? LIMIT 1'
  ),
  updateContradictionStatus: db.prepare(
    'UPDATE contradictions SET status = ?, resolution_reason = ?, resolved_at = unixepoch() WHERE id = ?'
  ),
  upsertAgent: db.prepare(`
    INSERT INTO agent_stats (agent_id, workspace_id) VALUES (?, ?)
    ON CONFLICT(workspace_id, agent_id) DO UPDATE SET last_active = unixepoch()
  `),
  incrementCreated: db.prepare(
    'UPDATE agent_stats SET memories_created = memories_created + 1 WHERE agent_id = ? AND workspace_id = ?'
  ),
  incrementConfirmed: db.prepare(
    'UPDATE agent_stats SET memories_confirmed = memories_confirmed + 1 WHERE agent_id = ? AND workspace_id = ?'
  ),
  incrementContradicted: db.prepare(
    'UPDATE agent_stats SET memories_contradicted = memories_contradicted + 1 WHERE agent_id = ? AND workspace_id = ?'
  ),
  recalculateReputation: db.prepare(
    'UPDATE agent_stats SET reputation_score = MIN(1.0, (memories_confirmed + 1.0) / (memories_contradicted + 1.0)) WHERE agent_id = ? AND workspace_id = ?'
  ),
  insertAttestation: db.prepare(`
    INSERT INTO attestations (
      attestation_id, query, timestamp, memories_retrieved,
      agent_id, session_id, signature, previous_hash, hash, workspace_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `),

  // -- Read --
  getById: db.prepare(
    'SELECT * FROM memories WHERE id = ? AND workspace_id = ? AND valid_until IS NULL'
  ),
  getByIdNs: db.prepare(
    "SELECT * FROM memories WHERE id = ? AND workspace_id = ? AND (namespace = ? OR namespace = ? OR namespace = 'shared') AND valid_until IS NULL"
  ),
  getAnyById: db.prepare(
    'SELECT * FROM memories WHERE id = ? AND workspace_id = ?'
  ),
  getRecent: db.prepare(
    'SELECT * FROM memories WHERE workspace_id = ? AND valid_until IS NULL ORDER BY created_at DESC LIMIT ?'
  ),
  getRecentNs: db.prepare(
    "SELECT * FROM memories WHERE workspace_id = ? AND (namespace = ? OR namespace = ? OR namespace = 'shared') AND valid_until IS NULL ORDER BY created_at DESC LIMIT ?"
  ),
  getImportant: db.prepare(
    'SELECT * FROM memories WHERE workspace_id = ? AND valid_until IS NULL ORDER BY importance_score DESC LIMIT ?'
  ),
  getImportantNs: db.prepare(
    "SELECT * FROM memories WHERE workspace_id = ? AND (namespace = ? OR namespace = ? OR namespace = 'shared') AND valid_until IS NULL ORDER BY importance_score DESC LIMIT ?"
  ),
  getAsOfNs: db.prepare(`
    SELECT * FROM memories
    WHERE workspace_id = ?
      AND (namespace = ? OR namespace = ? OR namespace = 'shared')
      AND valid_from <= ?
      AND (valid_until IS NULL OR valid_until > ?)
      AND assertion_time <= ?
    ORDER BY importance_score DESC, valid_from DESC, id DESC
    LIMIT ?
  `),
  getProvenance: db.prepare(
    'SELECT * FROM provenance WHERE memory_id = ? ORDER BY id DESC'
  ),
  getAllAgentStats: db.prepare(
    'SELECT * FROM agent_stats WHERE workspace_id = ? ORDER BY reputation_score DESC'
  ),
  getAttestation: db.prepare(
    'SELECT * FROM attestations WHERE attestation_id = ? AND workspace_id = ?'
  ),
  getLastAttestation: db.prepare(
    'SELECT * FROM attestations WHERE workspace_id = ? ORDER BY id DESC LIMIT 1'
  ),
  getAttestationsByDate: db.prepare(
    'SELECT * FROM attestations WHERE timestamp >= ? AND timestamp <= ? AND workspace_id = ? ORDER BY id ASC'
  ),

  // -- Update --
  updateContent: db.prepare(
    'UPDATE memories SET content = ? WHERE id = ? AND workspace_id = ?'
  ),
  updateTemporalStart: db.prepare(
    'UPDATE memories SET valid_from = ?, assertion_time = ? WHERE id = ? AND workspace_id = ?'
  ),
  archiveMemory: db.prepare(
    "UPDATE memories SET valid_until = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = ? AND workspace_id = ?"
  ),
  archiveMemoryAt: db.prepare(
    'UPDATE memories SET valid_until = ? WHERE id = ? AND workspace_id = ?'
  ),

  // -- Delete --
  deleteMemory: db.prepare(
    'DELETE FROM memories WHERE id = ? AND workspace_id = ?'
  ),
  deleteVec: db.prepare(
    'DELETE FROM memories_vec WHERE rowid = ?'
  ),

  // -- Memory Lifecycle --
  boost: db.prepare(`
    UPDATE memories
    SET access_count    = access_count + 1,
        importance_score = ROUND(MIN(importance_score + 0.1, 1.0), 4),
        last_accessed   = unixepoch()
    WHERE id = ? AND workspace_id = ?
  `),
  decay: db.prepare(`
    UPDATE memories
    SET importance_score = ROUND(MAX(importance_score * 0.95, 0.0), 4)
    WHERE workspace_id = ? AND (unixepoch() - last_accessed) > 604800
  `),

  // -- Search --
  searchFts: db.prepare(`
    SELECT memories_fts.rowid AS id, memories_fts.rank AS rank
    FROM memories_fts
    JOIN memories m ON m.id = memories_fts.rowid
    WHERE memories_fts MATCH ?
      AND m.workspace_id = ?
      AND (m.namespace = ? OR m.namespace = ? OR m.namespace = 'shared')
      AND m.valid_until IS NULL
    ORDER BY memories_fts.rank
    LIMIT ?
  `),
  searchVec: VECTOR_BACKEND === 'sqlite-vec'
    ? db.prepare(`
        SELECT memories_vec.rowid, memories_vec.distance
        FROM memories_vec
        JOIN memories m ON m.id = memories_vec.rowid
        WHERE memories_vec.embedding MATCH ?
          AND k = ?
          AND m.workspace_id = ?
          AND (m.namespace = ? OR m.namespace = ? OR m.namespace = 'shared')
          AND m.valid_until IS NULL
        LIMIT ?
      `)
    : (() => {
        const scanStmt = db.prepare(`
          SELECT v.rowid AS rowid, v.embedding AS embedding, m.namespace AS namespace
          FROM memories_vec v
          JOIN memories m ON m.id = v.rowid
          WHERE m.workspace_id = ?
            AND m.valid_until IS NULL
        `);
        const snapshotStmt = db.prepare(`
          SELECT COUNT(*) AS cnt, COALESCE(MAX(id), 0) AS max_id
          FROM memories
          WHERE workspace_id = ? AND valid_until IS NULL
        `);
        const vecCountStmt = db.prepare('SELECT COUNT(*) AS cnt FROM memories_vec');
        const ensureIndex = (wsId) => {
          let dv = 0;
          try { dv = db.pragma('data_version', { simple: true }); } catch (_) {}
          const snap = snapshotStmt.get(wsId);
          const vSnap = vecCountStmt.get();
          const cnt = Number(snap?.cnt || 0);
          const maxId = Number(snap?.max_id || 0);
          const vecCnt = Number(vSnap?.cnt || 0);
          if (
            vectorIndexState &&
            vectorIndexState.wsId === wsId &&
            vectorIndexState.dataVersion === dv &&
            vectorIndexState.activeCount === cnt &&
            vectorIndexState.maxId === maxId &&
            vectorIndexState.vecCount === vecCnt
          ) {
            return vectorIndexState.entries;
          }
          const entries = new Map();
          for (const r of scanStmt.all(wsId)) {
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
          vectorIndexState = { wsId, dataVersion: dv, activeCount: cnt, maxId, vecCount: vecCnt, entries };
          return entries;
        };
        return {
          all(queryBuf, _candidateLimit, wsId, first, second, limit) {
            const entries = ensureIndex(wsId);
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

  // -- Entity CRUD --
  insertEntity: db.prepare(
    'INSERT OR IGNORE INTO entities (name, type, workspace_id) VALUES (?, ?, ?)'
  ),
  getEntityByName: db.prepare(
    'SELECT * FROM entities WHERE name = ? AND workspace_id = ?'
  ),
  getEntityById: db.prepare(
    'SELECT * FROM entities WHERE id = ? AND workspace_id = ?'
  ),
  getAllEntities: db.prepare(
    'SELECT * FROM entities WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?'
  ),
  deleteEntity: db.prepare(
    'DELETE FROM entities WHERE id = ? AND workspace_id = ?'
  ),
  deleteEdgesByEntity: db.prepare(
    `DELETE FROM edges WHERE
     workspace_id = ? AND ((source_id = ? AND source_type = 'entity') OR
     (target_id = ? AND target_type = 'entity'))`
  ),

  // -- Edges --
  insertEdge: db.prepare(
    'INSERT INTO edges (source_id, target_id, relation, source_type, target_type, workspace_id) VALUES (?, ?, ?, ?, ?, ?)'
  ),
  getEdgesBySource: db.prepare(
    'SELECT * FROM edges WHERE source_id = ? AND source_type = ? AND workspace_id = ?'
  ),
  getEdgesByTarget: db.prepare(
    'SELECT * FROM edges WHERE target_id = ? AND target_type = ? AND workspace_id = ?'
  ),
  deleteEdgesByMemory: db.prepare(
    `DELETE FROM edges WHERE
     workspace_id = ? AND ((source_id = ? AND source_type = 'memory') OR
     (target_id = ? AND target_type = 'memory'))`
  ),

  // -- Dedup --
  findMemoryByContent: db.prepare(
    'SELECT id FROM memories WHERE content = ? AND workspace_id = ? AND valid_until IS NULL LIMIT 1'
  ),
  findMemoryByContentNs: db.prepare(
    "SELECT id FROM memories WHERE content = ? AND workspace_id = ? AND (namespace = ? OR namespace = ? OR namespace = 'shared') AND valid_until IS NULL LIMIT 1"
  ),

  // -- Hash-prefix lookup for git dedup (Bug 1 fix) --
  findMemoryByHashPrefix: db.prepare(
    'SELECT id FROM memories WHERE content LIKE ? AND workspace_id = ? AND valid_until IS NULL LIMIT 1'
  ),

  // -- Active memory count --
  getActiveMemoryCount: db.prepare(
    'SELECT COUNT(*) as count FROM memories WHERE workspace_id = ? AND valid_until IS NULL'
  ),
  getActiveMemoryCountNs: db.prepare(
    "SELECT COUNT(*) as count FROM memories WHERE workspace_id = ? AND (namespace = ? OR namespace = ? OR namespace = 'shared') AND valid_until IS NULL"
  ),

  // -- Namespace stats --
  getNamespaceStats: db.prepare(
    'SELECT namespace, COUNT(*) as count FROM memories WHERE workspace_id = ? AND valid_until IS NULL GROUP BY namespace ORDER BY count DESC'
  ),

  // -- Content size stats (exact character & token counts) --
  getContentStats: db.prepare(`
    SELECT
      COUNT(*)                      AS memory_count,
      COALESCE(SUM(LENGTH(content)), 0)  AS total_chars,
      COALESCE(AVG(LENGTH(content)), 0)  AS avg_chars,
      COALESCE(MAX(LENGTH(content)), 0)  AS max_chars,
      COALESCE(MIN(LENGTH(content)), 0)  AS min_chars
    FROM memories
    WHERE workspace_id = ? AND valid_until IS NULL
  `),

  // -- Namespace-level content stats --
  getNamespaceContentStats: db.prepare(`
    SELECT
      namespace,
      COUNT(*)                      AS count,
      COALESCE(SUM(LENGTH(content)), 0) AS total_chars
    FROM memories
    WHERE workspace_id = ? AND valid_until IS NULL
    GROUP BY namespace
    ORDER BY total_chars DESC
  `),

  // -- Memory History Chain (Feature 6: prepared statements) --
  getContradictionAncestors: db.prepare(
    'SELECT old_memory_id FROM contradictions WHERE new_memory_id = ?'
  ),
  getContradictionDescendants: db.prepare(
    'SELECT new_memory_id FROM contradictions WHERE old_memory_id = ?'
  ),

  // -- Watcher Offsets --
  getWatchPosition: db.prepare(
    'SELECT last_position FROM watched_files WHERE file_path = ? AND workspace_id = ?'
  ),
  upsertWatchPosition: db.prepare(`
    INSERT INTO watched_files (file_path, last_position, workspace_id)
    VALUES (?, ?, ?)
    ON CONFLICT(workspace_id, file_path) DO UPDATE SET last_position = excluded.last_position, updated_at = unixepoch()
  `),

  // -- Internal lookups (pre-compiled for hot-loop use) --
  getAttestationByHash: db.prepare(
    'SELECT * FROM attestations WHERE hash = ? AND workspace_id = ?'
  ),
  getMemoryParentId: db.prepare(
    'SELECT parent_id FROM memories WHERE id = ? AND workspace_id = ?'
  ),
  getMemoryChildren: db.prepare(
    'SELECT id FROM memories WHERE parent_id = ? AND workspace_id = ?'
  ),
  getMemoryContentById: db.prepare(
    'SELECT content FROM memories WHERE id = ? AND workspace_id = ?'
  ),
  getMemoryByIdRaw: db.prepare(
    'SELECT * FROM memories WHERE id = ? AND workspace_id = ? AND valid_until IS NULL'
  ),
  getMemoryLikeContent: db.prepare(
    'SELECT id FROM memories WHERE content LIKE ? AND workspace_id = ? AND valid_until IS NULL'
  ),
  getVecByRowId: db.prepare(
    'SELECT embedding FROM memories_vec WHERE rowid = ?'
  ),
  updateMemoryParentId: db.prepare(
    'UPDATE memories SET parent_id = ? WHERE id = ? AND workspace_id = ?'
  ),
  deleteProvenanceByMemoryId: db.prepare(
    'DELETE FROM provenance WHERE memory_id = ?'
  ),
  deleteContradictionsByMemoryId: db.prepare(
    'DELETE FROM contradictions WHERE old_memory_id = ? OR new_memory_id = ?'
  ),
  getReputationScore: db.prepare(
    'SELECT reputation_score FROM agent_stats WHERE agent_id = ? AND workspace_id = ?'
  ),
  updateProvenanceOwner: db.prepare(
    "UPDATE provenance SET source_type = 'agent', source_id = ?, confidence = 1.0 WHERE memory_id = ?"
  ),
  archiveMemoryById: db.prepare(
    "UPDATE memories SET valid_until = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = ? AND workspace_id = ?"
  ),
  getEdgesBySourceAndType: db.prepare(`
    SELECT * FROM edges
    WHERE workspace_id = ? AND ((source_id = ? AND source_type = ?)
       OR (target_id = ? AND target_type = ?))
  `),
  getMemoriesByEntityEdges: db.prepare(`
    SELECT * FROM edges
    WHERE workspace_id = ? AND ((source_id = ? AND source_type = 'entity' AND target_type = 'memory')
       OR (target_id = ? AND target_type = 'entity' AND source_type = 'memory'))
  `),
  consolidateVecSearch: VECTOR_BACKEND === 'sqlite-vec'
    ? db.prepare(`
        SELECT rowid AS id, distance
        FROM memories_vec
        WHERE embedding MATCH ?
        AND k = 30
      `)
    : (() => {
        const scanAll = db.prepare('SELECT rowid AS id, embedding FROM memories_vec');
        return {
          all(queryBuf) {
            const rows = scanAll.all();
            const scored = rows.map(r => ({
              id: Number(r.id),
              distance: l2DistanceFromBuffers(queryBuf, r.embedding)
            }));
            scored.sort((a, b) => a.distance - b.distance);
            return scored.slice(0, 30);
          }
        };
      })(),
  archiveAndInsertContradiction: db.prepare(
    "UPDATE memories SET valid_until = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE id = ?"
  ),
  archiveExpiredTransientMemories: db.prepare(`
    UPDATE memories 
    SET valid_until = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
    WHERE workspace_id = ? AND valid_until IS NULL 
      AND (content LIKE 'Reminder:%' OR content LIKE 'Note:%') 
      AND (unixepoch() - created_at) > 1209600
  `)
};

  databaseInitialized = true;

  try {
    const hasExpired = db.prepare(`
      SELECT 1 FROM memories
      WHERE workspace_id = ? AND valid_until IS NULL
        AND (content LIKE 'Reminder:%' OR content LIKE 'Note:%')
        AND (unixepoch() - created_at) > 1209600
      LIMIT 1
    `).get(WORKSPACE_ID);
    if (hasExpired) {
      archiveExpiredMemories();
    }
  } catch (_) {}
  return true;
}

// ============================================================
// SECRET DETECTION & REDACTION HELPERS
// ============================================================

function shannonEntropy(str) {
  if (!str || str.length === 0) return 0;
  const freq = new Map();
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    freq.set(ch, (freq.get(ch) || 0) + 1);
  }
  let entropy = 0;
  for (const count of freq.values()) {
    const p = count / str.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function isHyphenatedSlug(val) {
  if (!val) return false;
  // Matches prose/versioned slugs such as "pk-based", "session-cookies-v2", "supabase-auth-v2.1"
  return /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+(?:\.[0-9]+)*$/i.test(val) && !/[A-Z]{2,}/.test(val);
}

function isSecretShapedValue(rawVal) {
  const val = String(rawVal || '').trim();
  if (!val) return false;
  // Real vendor token prefix shapes with separator + minimum length (#105)
  if (/^(?:sk|rk|pk)[_-](?:live|test|proj)[_-][A-Za-z0-9_-]{12,}/i.test(val)) return true;
  if (/^(?:sk|rk|pk)[_-][A-Za-z0-9]{16,}/.test(val)) return true;
  if (/^gh[pous]_[A-Za-z0-9]{36,}/.test(val)) return true;
  if (/^github_pat_[A-Za-z0-9_]{20,}/.test(val)) return true;
  if (/^xox[abpr]-[A-Za-z0-9-]{10,}/.test(val)) return true;
  if (/^AKIA[0-9A-Z]{16,}\b/.test(val)) return true;
  if (/^AIza[0-9A-Za-z_-]{35}\b/.test(val)) return true;
  if (/^npm_[A-Za-z0-9]{36,}/.test(val)) return true;
  if (/^ey[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.test(val)) return true;
  if (isHyphenatedSlug(val)) return false;
  // High-entropy hex or mixed-character tokens
  if (val.length >= 16 && /^[A-Fa-f0-9]+$/.test(val) && shannonEntropy(val) >= 3.0) return true;
  if (val.length >= 16 && /[0-9]/.test(val) && /[a-zA-Z]/.test(val) && shannonEntropy(val) >= 3.3) return true;
  if (val.length >= 12 && /[a-z]/.test(val) && /[A-Z]/.test(val) && /[0-9]/.test(val) && shannonEntropy(val) >= 3.3) return true;
  return false;
}

/**
 * Detects sensitive/credential patterns in a string and replaces values with [REDACTED].
 * @param {string} content - The content to sanitize
 * @returns {string} Sanitized content
 */
export function redactSecrets(content) {
  if (!content || typeof content !== 'string') return content;

  let redacted = content;

  // 1. Redact credentials in connection strings / URIs
  // Matches scheme://user:pass@host and scheme://:pass@host
  const connectionStringRegex = /\b([a-zA-Z0-9+.-]+:\/\/)([^/:\s]*):([^@/:\s]+)(@[^/\s]+)/gi;
  redacted = redacted.replace(connectionStringRegex, (match, protocol, user, pass, host) => {
    return protocol + user + ':[REDACTED]' + host;
  });

  // 2. Redact key-value pairs matching credentials (retaining key/operator, redacting value)
  // Put compound credential keys (e.g. aws_secret_access_key, stripe_api_key) before shorter vendor prefixes (#105).
  const kvRegex = /['"]?\b((?:[a-z0-9]+_)*(?:secret_access_key|access_key_id|session_token|api[_-]?key|secret[_-]?key|auth[_-]?token|access[_-]?token|client[_-]?secret|private[_-]?key|ssh_passphrase|ssh_password|ssh_key_pass|ssh[_-]?(?:key|password|passphrase|pass)|password|passwd|pwd|passphrase|secret|credential)|aws_secret|aws_access_key|auth|access|client|aws|gcp|google|stripe|github|openai|vercel|heroku|slack|ssh)\b['"]?\s*(?:key|token|secret|password|pwd|passwd|value|string|id)?(?:\b|(?<=['"]))\s*([:=]|is|of|to|set\s+to|\(|\buses\b)\s*(?:'([^']{6,2048})'|"([^"]{6,2048})"|([^\s]+(?:\n(?![a-zA-Z0-9_-]+\s*[:=])(?=[^\s]+(?:\n|$))[^\s]+)*))/gi;

  redacted = redacted.replace(kvRegex, (match, key, op, sqVal, dqVal, uqVal) => {
    const val = sqVal || dqVal || uqVal;
    if (!val) return match;

    // Strip trailing parenthesis if operator is '(' and value has trailing parenthesis
    let cleanVal = val;
    if (op === '(' && val.endsWith(')')) {
      cleanVal = val.slice(0, -1);
    }

    if (/^<[^>]+>$/.test(cleanVal.trim())) return match;

    // #89 / #105: vendor/generic words and prose operators (is/to/uses/of) require
    // real secret shapes or high-entropy credential-like values, never ordinary words or slugs.
    const vendorGeneric = /^(stripe|github|openai|vercel|heroku|slack|aws|gcp|google|auth|access|client)$/i.test(key);
    const hasCredNoun = /(key|token|secret|password|passwd|pwd|passphrase|credential)/i.test(match.slice(0, match.indexOf(op)));
    const opTrimmed = String(op || '').trim().toLowerCase();
    const isProseOp = /^(is|of|to|uses)$/.test(opTrimmed);
    const isQuoted = Boolean(sqVal || dqVal);
    const secretShaped = isSecretShapedValue(cleanVal);

    if (vendorGeneric && !hasCredNoun && !secretShaped) return match;

    if (isProseOp && !isQuoted && !secretShaped) {
      if (/^[a-zA-Z]+$/.test(cleanVal) || isHyphenatedSlug(cleanVal)) {
        return match;
      }
      const looksLikeInlinePassword =
        hasCredNoun &&
        cleanVal.length >= 6 &&
        /[a-zA-Z]/.test(cleanVal) &&
        /[0-9@#$%^&*+=!~]/.test(cleanVal) &&
        !/^(?:oauth2|1password|base64|sha256|sha1|md5|aes256|aes128|utf8|ipv4|ipv6)$/i.test(cleanVal);
      if (!looksLikeInlinePassword) return match;
    }

    const lastIdx = match.lastIndexOf(cleanVal);
    if (lastIdx !== -1) {
      return match.slice(0, lastIdx) + '[REDACTED]' + match.slice(lastIdx + cleanVal.length);
    }
    return match;
  });

  // 3. Redact standalone common API keys and tokens
  const standalonePatterns = [
    /\b(sk-[a-zA-Z0-9]{48})\b/g, // OpenAI
    /\b(sk-proj-[a-zA-Z0-9-]{40,})\b/g, // OpenAI project
    /\b(gh[pous]_[a-zA-Z0-9]{36,255})\b/g, // GitHub PAT/Fine-grained
    /\b(xox[bapr]-[0-9]{12}-[a-zA-Z0-9]{24})\b/g, // Slack token
    /\b(AIzaSy[A-Za-z0-9_-]{33})\b/g, // Google API key
    /\b((?:sk|rk|pk)_(?:live|test)_[0-9a-zA-Z]{24,32})\b/g, // Stripe key
    /\b(AKIA[0-9A-Z]{16,40})\b/gi, // AWS Access Key ID (case-insensitive)
    /\b(ASCA[0-9A-Z]{16,40})\b/gi, // AWS ASCA Key
    /\b(npm_[a-zA-Z0-9]{36,255})\b/g, // npm token
    /\b(ey[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,})\b/g, // JWT token
    /-----BEGIN[A-Z0-9\s_-]+PRIVATE\s+KEY[A-Z0-9\s_-]*-----\s*[\s\S]*?-----END[A-Z0-9\s_-]+PRIVATE\s+KEY[A-Z0-9\s_-]*-----/gi, // PEM private key
  ];

  for (const pattern of standalonePatterns) {
    redacted = redacted.replace(pattern, '[REDACTED]');
  }

  // 4. Robust credential shape heuristic (independent of strict key-value punctuation)
  const containsCredKeyword = /\b(password|passwd|pwd|passphrase|pass|secret|token|api|credential|auth|ssh|aws)\b/i.test(redacted);
  if (containsCredKeyword) {
    // Match password-like tokens: length 6 to 64, containing both letters and digits/symbols
    const tokenRegex = /\b([a-zA-Z0-9_@#$%^&*+!~\-]{6,64})(?!\w)/g;
    
    redacted = redacted.replace(tokenRegex, (match) => {
      // Skip common query words, technical keywords, and hyphenated versioned slugs (#105)
      if (/^(password|passwd|pwd|passphrase|pass|secret|token|api|credential|auth|ssh|uses|with|key|from|here|what|have|this|that|your|same|then|want|more|base64|base64-like|base64-encoded|sha256|sha1|md5|aes256|aes128|utf8|utf-8|url|uri|ipv4|ipv6|http|https|sha-256|sha-1|oauth2|oauth|openid|saml|sso|jwt|1password)$/i.test(match)) {
        return match;
      }
      if (isHyphenatedSlug(match)) {
        return match;
      }
      
      const hasLetter = /[a-zA-Z]/.test(match);
      const hasDigitOrSpecialSymbol = /[0-9@#$%^&*+=!~]/.test(match);
      
      if (hasLetter && hasDigitOrSpecialSymbol) {
        // Require length >= 8 or containing special symbols/mixed case digits
        const isStrongSecretCandidate = match.length >= 8 || 
                                       (/[^a-zA-Z0-9_]/.test(match)) || 
                                       (/[A-Z]/.test(match) && /[0-9]/.test(match));
        
        if (isStrongSecretCandidate) {
          return '[REDACTED]';
        }
      }
      return match;
    });
  }

  return redacted;
}

// ============================================================
// CRUD FUNCTIONS
// Simple, one-purpose functions. No magic.
// ============================================================

/**
 * Insert a new memory into the memories table and log its provenance.
 * @param {string} content - Memory content
 * @param {number} importance - Importance score (0-1)
 * @param {Object} provenanceInfo - Provenance metadata
 * @param {string} namespace - Namespace for agent isolation (default: 'shared')
 * @returns {number} The new memory's ID
 */
export function insertMemory(content, importance = 1.0, provenanceInfo = null, namespace = 'shared', parentId = null, hierarchyLevel = 3, codeAnchors = null) {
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
  if (source_type === 'agent' && source_id) {
    source_id = source_id.toLowerCase();
  }
  const confidence = provenanceInfo?.confidence !== undefined ? provenanceInfo.confidence : 1.0;

  return runInTransaction(() => {
    const result = stmts.insertMemory.run(
      redactedContent,
      summary,
      clampedImportance,
      normalizedNamespace,
      parentId,
      hierarchyLevel || 3,
      WORKSPACE_ID,
      serializedAnchors
    );
    const id = Number(result.lastInsertRowid);
    stmts.insertProvenance.run(id, source_type, source_id, confidence);
    if (source_type === 'agent' && source_id) {
      incrementAgentStat(source_id, 'created');
    }
    return id;
  });
}

/**
 * Run a synchronous callback inside an atomic SQLite transaction (supports nested savepoints).
 */
export function runInTransaction(fn) {
  ensureDatabaseOpen();
  if (typeof dbInstance.transaction === 'function') {
    return dbInstance.transaction(fn)();
  }
  return fn();
}

/**
 * Atomically insert a memory, its provenance/agent stats, and its embedding vector
 * in a single SQLite transaction, updating the in-memory vector index write-through (#125).
 */
export function insertMemoryWithVector(
  content,
  importance = 1.0,
  provenanceInfo = null,
  namespace = 'shared',
  parentId = null,
  hierarchyLevel = 3,
  codeAnchors = null,
  embedding = null
) {
  const normalizedNamespace = String(namespace || 'shared').trim().toLowerCase();
  return runInTransaction(() => {
    const id = insertMemory(content, importance, provenanceInfo, normalizedNamespace, parentId, hierarchyLevel, codeAnchors);
    if (embedding) {
      insertVector(id, embedding, normalizedNamespace);
    }
    return id;
  });
}

/**
 * Store an embedding vector for a memory.
 * @param {number} id - Memory ID (used as rowid in vec table)
 * @param {Float32Array} embedding - 384-dim embedding vector
 * @param {string|null} namespaceHint - Optional namespace for write-through vector cache
 */
export function insertVector(id, embedding, namespaceHint = null) {
  stmts.insertVec.run(BigInt(id), Buffer.from(embedding.buffer, embedding.byteOffset, embedding.byteLength));
  if (vectorIndexState && vectorIndexState.wsId === WORKSPACE_ID) {
    let ns = namespaceHint;
    if (!ns) {
      const row = db.prepare('SELECT namespace, valid_until FROM memories WHERE id = ? AND workspace_id = ?').get(id, WORKSPACE_ID);
      if (row && row.valid_until === null) ns = row.namespace || 'shared';
    }
    if (ns) {
      const had = vectorIndexState.entries.has(Number(id));
      vectorIndexState.entries.set(Number(id), {
        rowid: Number(id),
        namespace: ns,
        vec: new Float32Array(embedding)
      });
      if (!had) {
        vectorIndexState.vecCount += 1;
        vectorIndexState.activeCount += 1;
      }
      if (Number(id) > vectorIndexState.maxId) vectorIndexState.maxId = Number(id);
    }
  }
}

/**
 * Find all memories that do not have a vector in the vector index.
 * @returns {Array<{id: number, content: string}>}
 */
export function getMemoriesMissingVectors() {
  return db.prepare(`
    SELECT id, content 
    FROM memories 
    WHERE id NOT IN (SELECT rowid FROM memories_vec) 
    AND workspace_id = ?
    AND valid_until IS NULL
  `).all(WORKSPACE_ID);
}

/**
 * Get a memory by ID. Boosts its importance on access.
 * @param {number} id - Memory ID
 * @param {string|null} namespace - Namespace filter (null = no filter)
 * @returns {object|null} The memory row, or null if not found
 */
export function getMemory(id, namespace = null) {
  const [first, second] = accessPair(namespace);
  const memory = stmts.getByIdNs.get(id, WORKSPACE_ID, first, second);
  if (memory) {
    boostMemory(id);
    memory.provenance = getProvenance(id);
  }
  return memory || null;
}

/**
 * Get a memory by ID WITHOUT boosting or checking bi-temporal validity.
 * @returns {object|null} The memory row, or null if not found
 */
export function getAnyMemoryById(id) {
  const memory = stmts.getAnyById.get(id, WORKSPACE_ID);
  if (memory) {
    memory.provenance = getProvenance(id);
  }
  return memory || null;
}

/**
 * Get a memory by ID WITHOUT boosting. Used internally for search results.
 * @param {number} id - Memory ID
 * @param {string|null} namespace - Namespace filter (null = no filter)
 * @returns {object|null} The memory row, or null if not found
 */
export function getMemoryById(id, namespace = null) {
  const [first, second] = accessPair(namespace);
  const memory = stmts.getByIdNs.get(id, WORKSPACE_ID, first, second);
  if (memory) {
    memory.provenance = getProvenance(id);
  }
  return memory || null;
}

/**
 * Update a memory's content. FTS5 index auto-updates via trigger.
 * Caller must also update the vector embedding separately.
 * @returns {boolean} true if the memory existed and was updated
 */
export function updateMemoryContent(id, content) {
  const redactedContent = redactSecrets(content);
  const result = stmts.updateContent.run(redactedContent, id, WORKSPACE_ID);
  return result.changes > 0;
}

/**
 * Delete a vector embedding by memory ID.
 */
export function deleteVec(id) {
  try { stmts.deleteVec.run(BigInt(id)); } catch (e) { /* may not exist */ }
  if (vectorIndexState) {
    if (vectorIndexState.entries.delete(Number(id))) {
      vectorIndexState.vecCount = Math.max(0, vectorIndexState.vecCount - 1);
    }
  }
}

/**
 * Delete a memory, its vector embedding, and all associated graph edges.
 * FTS5 index auto-updates via trigger.
 * @returns {boolean} true if the memory existed and was deleted
 */
export function deleteMemory(id, namespace = null) {
  if (!getMemoryById(id, namespace)) return false;
  stmts.deleteEdgesByMemory.run(WORKSPACE_ID, id, id);
  deleteVec(id);  // Remove vector first (no cascades on virtual tables)
  try {
    stmts.deleteProvenanceByMemoryId.run(id);
    stmts.deleteContradictionsByMemoryId.run(id, id);
  } catch (e) {
    console.error(`[scopekeep] Clean up provenance/contradictions error: ${e.message}`);
  }
  const result = stmts.deleteMemory.run(id, WORKSPACE_ID);
  return result.changes > 0;
}

/**
 * Get the N most recently created memories.
 * @param {number} limit - Max results
 * @param {string|null} namespace - Namespace filter (null = shared)
 */
export function getRecentMemories(limit = 10, namespace = null) {
  if (typeof limit !== 'number' || isNaN(limit) || limit <= 0) {
    throw new Error('Limit must be a positive integer.');
  }
  const parsedLimit = Math.floor(limit);
  const [first, second] = accessPair(namespace);
  const rows = stmts.getRecentNs.all(WORKSPACE_ID, first, second, parsedLimit);
  rows.forEach(r => {
    r.provenance = getProvenance(r.id);
  });
  return rows;
}

/**
 * Return the memories that were valid and already asserted at a point in time.
 * Timestamps use Unix milliseconds; provenance is included for review/audit UI.
 *
 * @param {number} asOf - Unix timestamp in milliseconds
 * @param {number} limit - Max results
 * @param {string|null} namespace - Namespace filter
 */
export function getMemoriesAsOf(asOf, limit = 50, namespace = null) {
  if (!Number.isFinite(asOf) || asOf < 0) {
    throw new Error('asOf must be a valid Unix timestamp in milliseconds.');
  }
  if (!Number.isFinite(limit) || limit <= 0) {
    throw new Error('Limit must be a positive integer.');
  }
  const timestamp = Math.trunc(asOf);
  const parsedLimit = Math.min(500, Math.floor(limit));
  const [first, second] = accessPair(namespace);
  const rows = stmts.getAsOfNs.all(
    WORKSPACE_ID,
    first,
    second,
    timestamp,
    timestamp,
    timestamp,
    parsedLimit
  );
  rows.forEach(row => {
    row.provenance = getProvenance(row.id);
  });
  return rows;
}

/**
 * Get the N most important memories (by importance_score).
 * @param {number} limit - Max results
 * @param {string|null} namespace - Namespace filter (null = shared)
 */
export function getImportantMemories(limit = 10, namespace = null) {
  if (typeof limit !== 'number' || isNaN(limit) || limit <= 0) {
    throw new Error('Limit must be a positive integer.');
  }
  const parsedLimit = Math.floor(limit);
  const [first, second] = accessPair(namespace);
  const rows = stmts.getImportantNs.all(WORKSPACE_ID, first, second, parsedLimit);
  rows.forEach(r => {
    r.provenance = getProvenance(r.id);
  });
  return rows;
}

// ============================================================
// MEMORY LIFECYCLE
// ============================================================

/**
 * Boost a memory's importance when it's accessed.
 * Increments access_count, adds 0.1 to importance (max 2.0),
 * and updates last_accessed timestamp.
 */
export function boostMemory(id) {
  stmts.boost.run(id, WORKSPACE_ID);
}

/**
 * Boost multiple retrieved memories in a single SQL statement instead of N
 * separate auto-commit transactions (#125).
 * @param {number[]} ids
 */
export function boostMemoriesBatch(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return;
  const uniqueIds = Array.from(new Set(ids.map(Number).filter(Number.isFinite)));
  if (uniqueIds.length === 0) return;
  if (uniqueIds.length === 1) {
    stmts.boost.run(uniqueIds[0], WORKSPACE_ID);
    return;
  }
  const placeholders = uniqueIds.map(() => '?').join(',');
  db.prepare(`
    UPDATE memories
    SET access_count     = access_count + 1,
        importance_score = ROUND(MIN(importance_score + 0.1, 1.0), 4),
        last_accessed    = unixepoch()
    WHERE workspace_id = ? AND id IN (${placeholders})
  `).run(WORKSPACE_ID, ...uniqueIds);
}

/**
 * Apply temporal decay to old memories.
 * Reduces importance by 5% for memories not accessed in 7+ days.
 * Called automatically every hour by the server.
 */
export function applyTemporalDecay() {
  const result = stmts.decay.run(WORKSPACE_ID);
  if (result.changes > 0) {
    console.error(`[scopekeep] Decay applied to ${result.changes} memories`);
  }
}

// ============================================================
// FTS5 QUERY PREPARATION
// ============================================================

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
  'of', 'is', 'was', 'are', 'be', 'been', 'has', 'had', 'do', 'does', 'did',
  'will', 'would', 'can', 'could', 'shall', 'should', 'may', 'might', 'must',
  'i', 'you', 'he', 'she', 'it', 'we', 'they', 'my', 'your', 'his', 'her',
  'its', 'our', 'their', 'me', 'him', 'us', 'them', 'what', 'which', 'who',
  'whom', 'when', 'where', 'why', 'how', 'this', 'that', 'these', 'those',
  'am', 'not', 'no', 'nor', 'if', 'because', 'so', 'as', 'until', 'while',
  'about', 'between', 'into', 'through', 'during', 'before', 'after',
  'above', 'below', 'up', 'down', 'out', 'off', 'over', 'under', 'again',
  'further', 'then', 'once', 'here', 'there', 'all', 'any', 'both', 'each',
  'few', 'more', 'most', 'other', 'some', 'such', 'only', 'own', 'same',
  'too', 'very', 'just', 'also', 'than', 'been', 'being', 'having', 'doing',
  'get', 'got', 'let', 'make', 'them', 'well', 'went', 'were', 'yes',
]);

/**
 * Prepare a natural-language query for FTS5 matching.
 * - Lowercases and tokenizes
 * - Removes English stopwords (common noise words)
 * - Joins remaining terms with OR for lenient matching
 * - The porter stemmer (set in tokenizer) handles morphological variants
 *
 * BM25 ranking ensures documents matching more terms rank highest.
 */
const MAX_FTS_QUERY_CHARS = 1000;
const MAX_FTS_TERMS = 32;

function quoteFtsTerm(term) {
  return `"${String(term).replace(/"/g, '""')}"`;
}

export function prepareFtsQuery(query) {
  if (query == null) return '';
  const cleaned = String(query).slice(0, MAX_FTS_QUERY_CHARS).toLowerCase().replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const terms = cleaned.split(/[^a-z0-9']+/).filter(t => t.length > 0).map(t => t.replace(/'/g, ''));
  const filtered = terms.filter(t => t.length > 1 && !STOPWORDS.has(t));
  const usable = (filtered.length > 0 ? filtered : terms.filter(t => t.length > 1)).slice(0, MAX_FTS_TERMS);

  if (usable.length === 0) return '';
  if (usable.length === 1) return quoteFtsTerm(usable[0]);

  // OR matching: any term can match, BM25 ranks by coverage.
  // Quoting keeps FTS5 operators / punctuation from being interpreted as syntax.
  return usable.map(quoteFtsTerm).join(' OR ');
}

// ============================================================
// SEARCH HELPERS (used by search.js)
// ============================================================

/**
 * Keyword search using FTS5 with BM25 ranking.
 * Uses query expansion (stopword removal, OR matching) and
 * the porter stemmer for morphological variant matching.
 * @returns {Array<{id: number, rank: number}>}
 */
export function searchKeyword(query, limit = 10, namespace = null) {
  const ftsQuery = prepareFtsQuery(query);
  if (!ftsQuery) return [];
  const parsedLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 10)));
  const [first, second] = accessPair(namespace);
  try {
    return stmts.searchFts.all(ftsQuery, WORKSPACE_ID, first, second, parsedLimit);
  } catch (_) {
    return [];
  }
}

/**
 * Vector similarity search using sqlite-vec KNN.
 * @param {Float32Array} embedding - Query vector (384-dim)
 * @returns {Array<{rowid: number, distance: number}>}
 */
export function searchVector(embedding, limit = 10, namespace = null) {
  if (typeof limit !== 'number' || isNaN(limit) || limit <= 0) {
    throw new Error('Limit must be a positive integer.');
  }
  const parsedLimit = Math.floor(limit);
  const [first, second] = accessPair(namespace);
  const candidateLimit = VECTOR_BACKEND === 'sqlite-vec'
    ? Math.max(parsedLimit, Number(db.prepare('SELECT COUNT(*) AS count FROM memories_vec').get().count))
    : parsedLimit;
  return stmts.searchVec.all(
    Buffer.from(embedding.buffer, embedding.byteOffset, embedding.byteLength),
    candidateLimit,
    WORKSPACE_ID,
    first,
    second,
    parsedLimit
  );
}

// ============================================================
// ENTITY FUNCTIONS (Knowledge Graph)
// ============================================================

/**
 * Create a named entity (person, tech, project, concept, file).
 * Silently skips if entity with that name already exists.
 * @returns {number|null} The entity ID, or null if already existed
 */
export function insertEntity(name, type) {
  const result = stmts.insertEntity.run(name, type, WORKSPACE_ID);
  if (result.changes === 0) {
    // Already exists — return existing ID
    const existing = stmts.getEntityByName.get(name, WORKSPACE_ID);
    return existing ? existing.id : null;
  }
  return Number(result.lastInsertRowid);
}

/**
 * Get an entity by its name.
 */
export function getEntityByName(name) {
  return stmts.getEntityByName.get(name, WORKSPACE_ID) || null;
}

/**
 * Get an entity by its ID.
 */
export function getEntityById(id) {
  return stmts.getEntityById.get(id, WORKSPACE_ID) || null;
}

/**
 * Get all entities, most recent first.
 */
export function getAllEntities(limit = 50) {
  return stmts.getAllEntities.all(WORKSPACE_ID, limit);
}

/**
 * Delete an entity and its edges.
 */
export function deleteEntity(id) {
  if (!getEntityById(id)) return false;
  stmts.deleteEdgesByEntity.run(WORKSPACE_ID, id, id);
  const result = stmts.deleteEntity.run(id, WORKSPACE_ID);
  return result.changes > 0;
}

/**
 * Create an edge connecting two nodes (entity↔entity or entity↔memory).
 */
export function insertEdge(sourceId, targetId, relation, sourceType, targetType) {
  if (sourceType === 'memory' && !getAnyMemoryById(sourceId)) throw new Error('Source memory is outside the active workspace.');
  if (targetType === 'memory' && !getAnyMemoryById(targetId)) throw new Error('Target memory is outside the active workspace.');
  if (sourceType === 'entity' && !getEntityById(sourceId)) throw new Error('Source entity is outside the active workspace.');
  if (targetType === 'entity' && !getEntityById(targetId)) throw new Error('Target entity is outside the active workspace.');
  stmts.insertEdge.run(sourceId, targetId, relation, sourceType, targetType, WORKSPACE_ID);
}

/**
 * Get all memories linked to an entity.
 */
export function getMemoriesByEntity(entityId, namespace = null) {
  if (!getEntityById(entityId)) return [];
  const edges = stmts.getMemoriesByEntityEdges.all(WORKSPACE_ID, entityId, entityId);
  const memoryIds = edges.map(e => e.source_type === 'memory' ? e.source_id : e.target_id);
  return memoryIds.map(id => getMemoryById(id, namespace)).filter(Boolean);
}

/**
 * Check if a memory with exact content already exists.
 * Used for deduplication.
 * @param {string} content - Exact content to match
 * @param {string|null} namespace - Namespace filter (null = global dedup)
 * @returns {boolean}
 */
export function memoryExists(content, namespace = null) {
  const [first, second] = accessPair(namespace);
  return stmts.findMemoryByContentNs.get(content, WORKSPACE_ID, first, second) !== undefined;
}

/**
 * Check if a memory exists by hash prefix pattern (LIKE query).
 * Used for git commit deduplication where we match `[hashPrefix]%`.
 * @param {string} pattern - SQL LIKE pattern to match (e.g. '[abc1234]%')
 * @returns {boolean}
 */
export function memoryExistsByHashPrefix(pattern) {
  return stmts.findMemoryByHashPrefix.get(pattern, WORKSPACE_ID) !== undefined;
}

/**
 * Get count of active (non-archived) memories.
 * @param {string|null} namespace - Namespace filter (null = all)
 * @returns {number}
 */
export function getActiveMemoryCount(namespace = null) {
  const [first, second] = accessPair(namespace);
  return stmts.getActiveMemoryCountNs.get(WORKSPACE_ID, first, second).count;
}

/**
 * Get namespace breakdown stats.
 * @returns {Array<{namespace: string, count: number}>}
 */
export function getNamespaceStats() {
  return stmts.getNamespaceStats.all(WORKSPACE_ID);
}

/**
 * Get exact content size metrics across all active memories.
 * Returns real character counts — divide by 4 for a precise token estimate
 * (standard GPT/Claude tokenizer approximation: ~4 chars per token).
 * @returns {{ memory_count, total_chars, avg_chars, max_chars, min_chars }}
 */
export function getContentStats() {
  const row = stmts.getContentStats.get(WORKSPACE_ID);
  const totalChars = Number(row.total_chars);
  const avgChars   = Number(row.avg_chars);
  return {
    memory_count:     Number(row.memory_count),
    total_chars:      totalChars,
    avg_chars:        Math.round(avgChars),
    max_chars:        Number(row.max_chars),
    min_chars:        Number(row.min_chars),
    // Exact token estimate (chars / 4 — standard tokenizer approximation)
    raw_tokens_exact: Math.ceil(totalChars / 4),
  };
}

/**
 * Get per-namespace content size stats with exact character counts.
 * @returns {Array<{namespace, count, total_chars, raw_tokens_exact}>}
 */
export function getNamespaceContentStats() {
  return stmts.getNamespaceContentStats.all(WORKSPACE_ID).map(row => ({
    namespace:        row.namespace,
    count:            Number(row.count),
    total_chars:      Number(row.total_chars),
    raw_tokens_exact: Math.ceil(Number(row.total_chars) / 4),
  }));
}


// ============================================================
// DEDUPLICATION BY EXACT CONTENT
// ============================================================

/**
 * Find memory by exact content.
 * @param {string} content
 * @param {string|null} namespace - Namespace filter (null = global)
 * @returns {object|null} The memory row, or null if not found
 */
export function getMemoryByContent(content, namespace = null) {
  const [first, second] = accessPair(namespace);
  const row = stmts.findMemoryByContentNs.get(content, WORKSPACE_ID, first, second);
  return row ? getMemoryById(row.id, namespace) : null;
}

// ============================================================
// TEMPORAL CONTRADICTIONS & AGENT STATS & ATTESTATIONS CRUD
// ============================================================

/**
 * Archive a memory and log the contradiction.
 */
export function logContradiction(oldMemoryId, newMemoryId, reason = '') {
  const oldMemory = getAnyMemoryById(oldMemoryId);
  const newMemory = getAnyMemoryById(newMemoryId);
  if (!oldMemory || !newMemory) {
    throw new Error('Contradiction links must remain inside the active workspace.');
  }
  // Use the new version's validity start as the exact hand-off boundary. If
  // both rows were created within one millisecond, advance the new version by
  // one millisecond so the old version still has a non-empty validity window.
  const boundary = Math.max(Number(newMemory.valid_from), Number(oldMemory.valid_from) + 1);
  if (boundary !== Number(newMemory.valid_from)) {
    stmts.updateTemporalStart.run(boundary, boundary, newMemoryId, WORKSPACE_ID);
  }
  stmts.archiveMemoryAt.run(boundary, oldMemoryId, WORKSPACE_ID);
  const existingPair = stmts.findContradictionPair.get(oldMemoryId, newMemoryId);
  if (existingPair) {
    stmts.updateContradictionStatus.run('superseded', reason, existingPair.id);
  } else {
    stmts.insertContradiction.run(oldMemoryId, newMemoryId, reason, 'superseded');
  }

  // Set parent_id to link memories for bidirectional history tracing (always newer pointing to older)
  try {
    const parentId = Math.min(oldMemoryId, newMemoryId);
    const childId = Math.max(oldMemoryId, newMemoryId);
    stmts.updateMemoryParentId.run(parentId, childId, WORKSPACE_ID);
  } catch (e) {
    console.error(`[scopekeep] Failed to set parent_id on contradiction: ${e.message}`);
  }

  // Retrieve provenance of both versions for game-theoretic reputation calculation
  const oldProvenance = getProvenance(oldMemoryId);
  const newProvenance = getProvenance(newMemoryId);

  if (oldProvenance && oldProvenance.source_type === 'agent' && oldProvenance.source_id) {
    const isSelfCorrection = (newProvenance && newProvenance.source_id &&
                              newProvenance.source_id.toLowerCase() === oldProvenance.source_id.toLowerCase()) ||
                             reason.includes('update_memory');
    if (!isSelfCorrection) {
      // Different agent/manual source contradicts the old memory
      incrementAgentStat(oldProvenance.source_id, 'contradicted');

      // Boost reputation of the confirmer/contradictor if it's an agent
      if (newProvenance && newProvenance.source_type === 'agent' && newProvenance.source_id !== oldProvenance.source_id) {
        incrementAgentStat(newProvenance.source_id, 'confirmed');
      }
    }
  }
}

/**
 * Record a pending contradiction/supersession link without closing valid_until
 * or mutating agent reputation (#104 / #126). Used so recall can demote and
 * clearly label older decisions while keeping them retrievable in review mode.
 */
export function logPendingContradiction(oldMemoryId, newMemoryId, reason = '', status = 'pending_review') {
  const oldMemory = getAnyMemoryById(oldMemoryId);
  const newMemory = getAnyMemoryById(newMemoryId);
  if (!oldMemory || !newMemory) {
    throw new Error('Contradiction links must remain inside the active workspace.');
  }
  const existingPair = stmts.findContradictionPair.get(oldMemoryId, newMemoryId);
  if (existingPair) {
    if (existingPair.status !== 'superseded') {
      stmts.updateContradictionStatus.run(status, reason, existingPair.id);
    }
    return;
  }
  stmts.insertContradiction.run(oldMemoryId, newMemoryId, reason, status);
}

/**
 * Resolve supersession/pending-review status for a set of memory IDs in the
 * active workspace, following chains up to the latest active replacement (#126).
 * @param {number[]} memoryIds
 * @returns {Map<number, { status: 'superseded'|'pending_review', superseded_by: number, direct_superseded_by: number, reason: string|null }>}
 */
export function getSupersessionStatusMap(memoryIds) {
  const result = new Map();
  if (!Array.isArray(memoryIds) || memoryIds.length === 0) return result;
  const uniqueIds = Array.from(new Set(memoryIds.map(Number).filter(Number.isFinite)));
  if (uniqueIds.length === 0) return result;

  const placeholders = uniqueIds.map(() => '?').join(',');
  const directRows = db.prepare(`
    SELECT c.old_memory_id, c.new_memory_id, COALESCE(c.status, 'superseded') AS status, c.resolution_reason
    FROM contradictions c
    INNER JOIN memories om ON om.id = c.old_memory_id AND om.workspace_id = ?
    INNER JOIN memories nm ON nm.id = c.new_memory_id AND nm.workspace_id = ?
    WHERE c.old_memory_id IN (${placeholders})
      AND COALESCE(c.status, 'superseded') IN ('superseded', 'pending_review')
    ORDER BY c.id DESC
  `).all(WORKSPACE_ID, WORKSPACE_ID, ...uniqueIds);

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

  const nextLinkStmt = db.prepare(`
    SELECT c.new_memory_id, COALESCE(c.status, 'superseded') AS status
    FROM contradictions c
    INNER JOIN memories nm ON nm.id = c.new_memory_id AND nm.workspace_id = ?
    WHERE c.old_memory_id = ?
      AND COALESCE(c.status, 'superseded') IN ('superseded', 'pending_review')
    ORDER BY c.id DESC
    LIMIT 1
  `);
  const activeCheckStmt = db.prepare(
    'SELECT id FROM memories WHERE id = ? AND workspace_id = ? AND valid_until IS NULL'
  );

  for (const [oldId, direct] of directByOld.entries()) {
    let curr = direct.newId;
    const visited = new Set([oldId, curr]);
    let lastActive = activeCheckStmt.get(curr, WORKSPACE_ID) ? curr : null;
    for (let hop = 0; hop < 10; hop++) {
      const next = nextLinkStmt.get(WORKSPACE_ID, curr);
      if (!next) break;
      const nextId = Number(next.new_memory_id);
      if (visited.has(nextId)) break;
      visited.add(nextId);
      curr = nextId;
      if (activeCheckStmt.get(curr, WORKSPACE_ID)) {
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

/**
 * Get provenance for a memory.
 */
export function getProvenance(memoryId) {
  const prov = stmts.getProvenance.get(memoryId) || null;
  if (prov && prov.source_type === 'agent' && prov.source_id) {
    prov.source_id = prov.source_id.toLowerCase();
  }
  return prov;
}

/**
 * Update agent reputation counters.
 */
export function incrementAgentStat(agentId, action) {
  const normalizedAgentId = agentId.toLowerCase();
  if (normalizedAgentId === 'antigravity-worker' || normalizedAgentId === 'user-dialogue') {
    return; // Ignore internal/system identities from reputation penalties
  }
  stmts.upsertAgent.run(normalizedAgentId, WORKSPACE_ID);
  if (action === 'created') {
    stmts.incrementCreated.run(normalizedAgentId, WORKSPACE_ID);
  } else if (action === 'confirmed') {
    stmts.incrementConfirmed.run(normalizedAgentId, WORKSPACE_ID);
  } else if (action === 'contradicted') {
    stmts.incrementContradicted.run(normalizedAgentId, WORKSPACE_ID);
  }
  stmts.recalculateReputation.run(normalizedAgentId, WORKSPACE_ID);
}

/**
 * Get all agent stats.
 */
export function getAllAgentStats() {
  return stmts.getAllAgentStats.all(WORKSPACE_ID);
}

/**
 * Upsert agent signature / record attestation in database.
 */
export function insertAttestation(att) {
  db.prepare(`
    INSERT INTO attestations (
      attestation_id, query, timestamp, memories_retrieved,
      agent_id, session_id, signature, previous_hash, hash, workspace_id, workspace_mode
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    att.attestation_id,
    att.query,
    att.timestamp,
    JSON.stringify(att.memories_retrieved),
    att.agent_id || null,
    att.session_id || null,
    att.signature,
    att.previous_hash || null,
    att.hash,
    WORKSPACE_ID,
    att.workspace_mode || null
  );
}

/**
 * Atomically append an attestation after acquiring SQLite's write lock.
 * The callback receives the current workspace chain head and returns a signed record.
 */
export function appendAttestation(createRecord) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const previous = stmts.getLastAttestation.get(WORKSPACE_ID) || null;
    const record = createRecord(previous);
    insertAttestation(record);
    db.exec('COMMIT');
    return record;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }
}

/**
 * Retrieve a specific attestation by ID.
 */
export function getAttestationById(attestationId) {
  return stmts.getAttestation.get(attestationId, WORKSPACE_ID) || null;
}

/**
 * Retrieve the last attestation logged for chaining.
 */
export function getLastAttestation() {
  return stmts.getLastAttestation.get(WORKSPACE_ID) || null;
}

/**
 * Retrieve attestations within a timestamp range.
 */
export function getAttestationsByDateRange(startDate, endDate) {
  return stmts.getAttestationsByDate.all(startDate, endDate, WORKSPACE_ID);
}

/**
 * Traverses contradictions to get historical versions of a memory.
 */
export function getMemoryHistoryChain(memoryId) {
  const versions = new Set();
  const queue = [memoryId];

  while (queue.length > 0) {
    const currentId = queue.shift();
    if (versions.has(currentId)) continue;
    versions.add(currentId);

    // 1. Find parent (ancestor) from memories table
    const row = stmts.getMemoryParentId.get(currentId, WORKSPACE_ID);
    if (row && row.parent_id !== null) {
      if (!versions.has(row.parent_id)) queue.push(row.parent_id);
    }

    // 2. Find children (descendants) from memories table
    const children = stmts.getMemoryChildren.all(currentId, WORKSPACE_ID);
    for (const child of children) {
      if (!versions.has(child.id)) queue.push(child.id);
    }

    // 3. Fallback: Find ancestors (replaced by current) from contradictions table
    const ancestors = stmts.getContradictionAncestors.all(currentId);
    ancestors.forEach(a => {
      if (!versions.has(a.old_memory_id)) queue.push(a.old_memory_id);
    });

    // 4. Fallback: Find descendants (replaces current) from contradictions table
    const descendants = stmts.getContradictionDescendants.all(currentId);
    descendants.forEach(d => {
      if (!versions.has(d.new_memory_id)) queue.push(d.new_memory_id);
    });
  }

  const ids = Array.from(versions);
  if (ids.length === 0) return [];

  const placeholders = ids.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT * FROM memories
    WHERE workspace_id = ? AND id IN (${placeholders})
    ORDER BY created_at ASC
  `).all(WORKSPACE_ID, ...ids);

  for (const row of rows) {
    const prov = getProvenance(row.id);
    if (prov) {
      row.source_type = prov.source_type;
      row.source_id = prov.source_id;
      row.confidence = prov.confidence;
    } else {
      row.source_type = 'manual';
      row.source_id = null;
      row.confidence = 1.0;
    }
    if (row.source_type === 'agent' && row.source_id) {
      row.source_id = row.source_id.toLowerCase();
    }
  }

  return rows;
}

/**
 * Search all memories FTS (including archived memories).
 */
export function searchAllMemoriesFts(queryText, limit = 10) {
  const ftsQuery = prepareFtsQuery(queryText);
  if (!ftsQuery) return [];
  const parsedLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 10)));
  try {
    const [first, second] = accessPair(null);
    return stmts.searchFts.all(ftsQuery, WORKSPACE_ID, first, second, parsedLimit);
  } catch (e) {
    return [];
  }
}

export function escapeLikePattern(value) {
  return String(value ?? '').replace(/[\\%_]/g, '\\$&');
}

/**
 * Retrieve the last read position of a watched file.
 */
export function getWatchPosition(filePath) {
  const row = stmts.getWatchPosition.get(filePath, WORKSPACE_ID);
  return row ? row.last_position : 0;
}

/**
 * Upsert the last read position of a watched file.
 */
export function upsertWatchPosition(filePath, position) {
  stmts.upsertWatchPosition.run(filePath, position, WORKSPACE_ID);
}

// ============================================================
// WORKSPACE PRIVACY CONTROLS
// ============================================================

function encodeSqliteValue(value) {
  if (Buffer.isBuffer(value)) {
    return { encoding: 'base64', data: value.toString('base64') };
  }
  if (value instanceof Uint8Array) {
    return { encoding: 'base64', data: Buffer.from(value).toString('base64') };
  }
  return value;
}

function encodeRows(rows) {
  return rows.map(row => Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, encodeSqliteValue(value)])
  ));
}

/**
 * Export every record owned by a workspace, including archived memories,
 * derived vector data, provenance, graph data, watcher offsets, and evidence.
 */
export function exportWorkspaceData(workspaceId = WORKSPACE_ID) {
  if (!workspaceId || typeof workspaceId !== 'string') {
    throw new Error('A valid workspace ID is required for privacy export.');
  }

  const records = {
    memories: db.prepare(`
      SELECT * FROM memories
      WHERE workspace_id = ?
      ORDER BY id ASC
    `).all(workspaceId),
    provenance: db.prepare(`
      SELECT p.*
      FROM provenance p
      JOIN memories m ON m.id = p.memory_id
      WHERE m.workspace_id = ?
      ORDER BY p.id ASC
    `).all(workspaceId),
    contradictions: db.prepare(`
      SELECT DISTINCT c.*
      FROM contradictions c
      LEFT JOIN memories old_m ON old_m.id = c.old_memory_id
      LEFT JOIN memories new_m ON new_m.id = c.new_memory_id
      WHERE old_m.workspace_id = ? OR new_m.workspace_id = ?
      ORDER BY c.id ASC
    `).all(workspaceId, workspaceId),
    vectors: encodeRows(db.prepare(`
      SELECT v.rowid AS memory_id, v.embedding
      FROM memories_vec v
      JOIN memories m ON m.id = v.rowid
      WHERE m.workspace_id = ?
      ORDER BY v.rowid ASC
    `).all(workspaceId)),
    entities: db.prepare('SELECT * FROM entities WHERE workspace_id = ? ORDER BY id ASC').all(workspaceId),
    edges: db.prepare('SELECT * FROM edges WHERE workspace_id = ? ORDER BY id ASC').all(workspaceId),
    agent_stats: db.prepare('SELECT * FROM agent_stats WHERE workspace_id = ? ORDER BY agent_id ASC').all(workspaceId),
    attestations: db.prepare('SELECT * FROM attestations WHERE workspace_id = ? ORDER BY id ASC').all(workspaceId),
    watched_files: db.prepare('SELECT * FROM watched_files WHERE workspace_id = ? ORDER BY file_path ASC').all(workspaceId),
    token_metrics: db.prepare('SELECT * FROM token_metrics WHERE workspace_id = ? ORDER BY id ASC').all(workspaceId)
  };

  return {
    format: 'scopekeep-workspace-export',
    format_version: 1,
    exported_at: new Date().toISOString(),
    workspace_id: workspaceId,
    workspace_root: workspaceId === WORKSPACE_ID ? WORKSPACE_ROOT : null,
    schema: Object.fromEntries(
      db.prepare('SELECT key, value FROM schema_meta ORDER BY key ASC')
        .all()
        .map(row => [row.key, row.value])
    ),
    records,
    counts: Object.fromEntries(
      Object.entries(records).map(([name, rows]) => [name, rows.length])
    )
  };
}

function countWorkspaceRecords(workspaceId) {
  const directTables = ['memories', 'entities', 'edges', 'agent_stats', 'attestations', 'watched_files', 'token_metrics'];
  const counts = Object.fromEntries(directTables.map(table => [
    table,
    Number(db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE workspace_id = ?`).get(workspaceId).count)
  ]));

  counts.provenance = Number(db.prepare(`
    SELECT COUNT(*) AS count
    FROM provenance p
    JOIN memories m ON m.id = p.memory_id
    WHERE m.workspace_id = ?
  `).get(workspaceId).count);
  counts.contradictions = Number(db.prepare(`
    SELECT COUNT(DISTINCT c.id) AS count
    FROM contradictions c
    LEFT JOIN memories old_m ON old_m.id = c.old_memory_id
    LEFT JOIN memories new_m ON new_m.id = c.new_memory_id
    WHERE old_m.workspace_id = ? OR new_m.workspace_id = ?
  `).get(workspaceId, workspaceId).count);
  counts.vectors = Number(db.prepare(`
    SELECT COUNT(*) AS count
    FROM memories_vec v
    JOIN memories m ON m.id = v.rowid
    WHERE m.workspace_id = ?
  `).get(workspaceId).count);

  return counts;
}

/**
 * Permanently remove every record owned by a workspace and verify the result.
 * This is deliberately not exposed as an agent-callable MCP tool.
 */
export function purgeWorkspaceData({ workspaceId = WORKSPACE_ID, vacuum = true } = {}) {
  if (!workspaceId || typeof workspaceId !== 'string') {
    throw new Error('A valid workspace ID is required for workspace purge.');
  }

  const before = countWorkspaceRecords(workspaceId);
  const memoryIds = db.prepare(
    'SELECT id FROM memories WHERE workspace_id = ? ORDER BY id ASC'
  ).all(workspaceId).map(row => row.id);

  db.exec('BEGIN IMMEDIATE');
  try {
    const deleteVector = db.prepare('DELETE FROM memories_vec WHERE rowid = ?');
    for (const id of memoryIds) deleteVector.run(BigInt(id));

    db.prepare(`
      DELETE FROM contradictions
      WHERE old_memory_id IN (SELECT id FROM memories WHERE workspace_id = ?)
         OR new_memory_id IN (SELECT id FROM memories WHERE workspace_id = ?)
    `).run(workspaceId, workspaceId);
    db.prepare(`
      DELETE FROM provenance
      WHERE memory_id IN (SELECT id FROM memories WHERE workspace_id = ?)
    `).run(workspaceId);
    db.prepare('DELETE FROM edges WHERE workspace_id = ?').run(workspaceId);
    db.prepare('DELETE FROM entities WHERE workspace_id = ?').run(workspaceId);
    db.prepare('DELETE FROM agent_stats WHERE workspace_id = ?').run(workspaceId);
    db.prepare('DELETE FROM attestations WHERE workspace_id = ?').run(workspaceId);
    db.prepare('DELETE FROM watched_files WHERE workspace_id = ?').run(workspaceId);
    db.prepare('DELETE FROM token_metrics WHERE workspace_id = ?').run(workspaceId);
    db.prepare('DELETE FROM memories WHERE workspace_id = ?').run(workspaceId);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw error;
  }

  if (DB_PATH !== ':memory:') {
    db.pragma('wal_checkpoint(TRUNCATE)');
    if (vacuum) db.exec('VACUUM');
  }

  const after = countWorkspaceRecords(workspaceId);
  const verified = Object.values(after).every(count => count === 0);
  if (!verified) {
    throw new Error(`Workspace purge verification failed: ${JSON.stringify(after)}`);
  }

  return {
    workspace_id: workspaceId,
    purged_at: new Date().toISOString(),
    secure_delete: db.pragma('secure_delete', { simple: true }) === 1,
    wal_checkpointed: DB_PATH !== ':memory:',
    vacuumed: DB_PATH !== ':memory:' && vacuum,
    before,
    after,
    verified
  };
}

// ============================================================
// CLEANUP
// ============================================================

/**
 * Archive transient memories (reminders and notes) older than 14 days.
 * Returns the count of archived memories.
 */
export function archiveExpiredMemories() {
  try {
    const info = stmts.archiveExpiredTransientMemories.run(WORKSPACE_ID);
    if (info.changes > 0) {
      console.error(`[scopekeep] Archived ${info.changes} expired transient memories (Note/Reminder older than 14 days).`);
    }
    return info.changes;
  } catch (e) {
    console.error(`[scopekeep] Failed to archive expired memories: ${e.message}`);
    return 0;
  }
}

/**
 * Record one real token-economics event for a retrieval, context pack, or dedup/supersession action.
 */
export function recordTokenMetric({
  tool,
  agentId = null,
  baselineTokens = 0,
  deliveredTokens = 0,
  wireSavedTokens = 0,
  memoriesTotal = 0,
  memoriesDelivered = 0,
  staleFiltered = 0,
  duplicatesAvoided = 0
} = {}) {
  try {
    const base = Math.max(0, Math.round(Number(baselineTokens) || 0));
    const deliv = Math.max(0, Math.round(Number(deliveredTokens) || 0));
    const saved = Math.max(0, base - deliv);
    const wireSaved = Math.max(0, Math.round(Number(wireSavedTokens) || 0));
    db.prepare(`
      INSERT INTO token_metrics (
        workspace_id, tool, agent_id, baseline_tokens, delivered_tokens,
        saved_tokens, wire_saved_tokens, memories_total, memories_delivered,
        stale_filtered, duplicates_avoided, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      WORKSPACE_ID,
      String(tool || 'unknown'),
      agentId ? String(agentId) : null,
      base,
      deliv,
      saved,
      wireSaved,
      Math.max(0, Math.round(Number(memoriesTotal) || 0)),
      Math.max(0, Math.round(Number(memoriesDelivered) || 0)),
      Math.max(0, Math.round(Number(staleFiltered) || 0)),
      Math.max(0, Math.round(Number(duplicatesAvoided) || 0)),
      Math.floor(Date.now() / 1000)
    );
    return { baseline_tokens: base, delivered_tokens: deliv, saved_tokens: saved, wire_saved_tokens: wireSaved };
  } catch (_) {
    return { baseline_tokens: 0, delivered_tokens: 0, saved_tokens: 0, wire_saved_tokens: 0 };
  }
}

/**
 * Backfill or tighten compressed summaries on active workspace memories using on-device compressFact().
 */
export function optimizeWorkspaceSummaries() {
  const rows = db.prepare(`
    SELECT id, content, summary
    FROM memories
    WHERE workspace_id = ? AND valid_until IS NULL
  `).all(WORKSPACE_ID);

  const updateStmt = db.prepare('UPDATE memories SET summary = ? WHERE id = ? AND workspace_id = ?');
  let updated = 0;
  let charsSaved = 0;

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const r of rows) {
      const compact = compressFact(r.content);
      const prevLen = (r.summary || r.content || '').length;
      if (!r.summary || r.summary.length > compact.length + 10) {
        updateStmt.run(compact, r.id, WORKSPACE_ID);
        updated += 1;
        charsSaved += Math.max(0, prevLen - compact.length);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }

  return {
    scanned: rows.length,
    updated,
    tokens_trimmed: Math.ceil(charsSaved / 4)
  };
}

const closeHooks = new Set();

export function registerCloseHook(fn) {
  if (typeof fn === 'function') closeHooks.add(fn);
}

/**
 * Close the database connection. Call on shutdown.
 */
export function closeDatabase() {
  for (const fn of closeHooks) {
    try { fn(); } catch (_) {}
  }
  if (!databaseInitialized || !dbInstance) {
    return;
  }
  try { dbInstance.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
  try { dbInstance.close(); } catch (_) {}
  dbInstance = null;
  stmtsInstance = null;
  databaseInitialized = false;
  databaseClosed = true;
  resetVectorIndex();
  console.error('[scopekeep] Database closed');
}

export function isDatabaseOpen() {
  return Boolean(databaseInitialized && dbInstance);
}

export default db;

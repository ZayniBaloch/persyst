#!/usr/bin/env node

/**
 * import-rules.js — ScopeKeep Project Rules Importer CLI (#91, #109)
 *
 * Imports atomic rules & decisions from CLAUDE.md, AGENTS.md, .cursorrules,
 * .cursor/rules/*.mdc, and .github/copilot-instructions.md with automatic
 * code-anchor extraction for referenced repo files.
 *
 * Hardening (#109):
 *   - Redacts secrets via redactSecrets() before printing, deduplicating, or embedding.
 *   - Deduplicates against both full prefixed text and unprefixed original text.
 *   - Leaves filesystem and DB strictly untouched during --dry-run (no DB/key creation,
 *     no access_count bump, no attestation writes).
 */

import { existsSync, readFileSync } from 'fs';
import { createHash } from 'crypto';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import {
  extractRulesFromWorkspace,
  normalizeRuleForDedup
} from '../src/rules-importer.js';
import { getScopeKeepDir } from '../src/paths.js';
import { getEnv } from '../src/env.js';
import {
  resolveWorkspaceId,
  resolveWorkspaceRoot
} from '../src/workspace.js';
import {
  isEncryptedSqliteFile,
  openSqliteConnection
} from '../src/sqlite-compat.js';
import { generateEmbedding } from '../src/embeddings.js';

const DEDUP_THRESHOLD = 0.88;

export function parseImportRulesArgs(args = []) {
  const dryRun = args.includes('--dry-run');
  const skipEmbeddings = args.includes('--skip-embeddings');
  const help = args.includes('--help') || args.includes('-h');
  const scopeArg = args.find(a => a.startsWith('--scope='));
  const scope = (scopeArg ? scopeArg.slice('--scope='.length) : 'project').trim().toLowerCase();
  const nsArg = args.find(a => a.startsWith('--namespace='));
  const namespace = (nsArg ? nsArg.slice('--namespace='.length) : 'shared').trim().toLowerCase() || 'shared';

  const positional = args.filter(a => !a.startsWith('--') && !a.startsWith('-'));
  const targetPath = positional[0] || null;

  return { dryRun, skipEmbeddings, help, scope, namespace, targetPath };
}

function l2DistanceToSimilarity(a, b) {
  if (!a || !b) return 0;
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let sum = 0;
  for (let i = 0; i < len; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.max(0, 1 - sum / 2);
}

function bufferToFloat32(buf) {
  if (!buf) return null;
  if (buf instanceof Float32Array) return buf;
  const view = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  return new Float32Array(view.buffer, view.byteOffset, Math.floor(view.byteLength / 4));
}

function readExistingDbKeyHex(dbPath) {
  const configured = process.env.SCOPEKEEP_DB_KEY;
  if (configured && configured.length >= 16) {
    return createHash('sha256').update(configured).digest('hex');
  }
  const keyPath = process.env.SCOPEKEEP_DB_KEY_FILE || join(dirname(dbPath), 'scopekeep.key');
  if (!existsSync(keyPath)) return null;
  const material = readFileSync(keyPath, 'utf8').trim();
  if (material.length < 32) return null;
  return createHash('sha256').update(material).digest('hex');
}

function readExistingStateReadOnly(dbPath, { namespace, workspaceId, isGlobal, loadVectors }) {
  const exactSet = new Set();
  const normalizedSet = new Set();
  const vectors = [];

  if (!dbPath || dbPath === ':memory:' || !existsSync(dbPath)) {
    return { exactSet, normalizedSet, vectors };
  }

  const encrypted = isEncryptedSqliteFile(dbPath);
  const { connection } = openSqliteConnection(dbPath, {
    readonly: true,
    requireEncryption: encrypted
  });

  try {
    if (encrypted) {
      const hexKey = readExistingDbKeyHex(dbPath);
      if (hexKey) {
        connection.pragma(`key='${hexKey}'`);
      }
    }
    const rows = isGlobal
      ? connection.prepare(
          'SELECT id, content FROM memories WHERE namespace = ? AND valid_until IS NULL'
        ).all(namespace)
      : connection.prepare(
          'SELECT id, content FROM memories WHERE workspace_id = ? AND namespace = ? AND valid_until IS NULL'
        ).all(workspaceId, namespace);

    const activeIds = new Set();
    for (const row of rows) {
      exactSet.add(row.content);
      normalizedSet.add(normalizeRuleForDedup(row.content));
      activeIds.add(Number(row.id));
    }

    if (loadVectors && activeIds.size > 0) {
      try {
        const vecRows = connection.prepare('SELECT rowid AS id, embedding FROM memories_vec').all();
        for (const v of vecRows) {
          if (activeIds.has(Number(v.id)) && v.embedding) {
            vectors.push({ id: Number(v.id), vec: bufferToFloat32(v.embedding) });
          }
        }
      } catch (_) {}
    }
  } finally {
    try { connection.close(); } catch (_) {}
  }

  return { exactSet, normalizedSet, vectors };
}

function readExistingStateFromOpenDb(conn, { namespace, workspaceId, isGlobal, loadVectors }) {
  const exactSet = new Set();
  const normalizedSet = new Set();
  const vectors = [];

  if (!conn) return { exactSet, normalizedSet, vectors };

  const rows = isGlobal
    ? conn.prepare(
        'SELECT id, content FROM memories WHERE namespace = ? AND valid_until IS NULL'
      ).all(namespace)
    : conn.prepare(
        'SELECT id, content FROM memories WHERE workspace_id = ? AND namespace = ? AND valid_until IS NULL'
      ).all(workspaceId, namespace);

  const activeIds = new Set();
  for (const row of rows) {
    exactSet.add(row.content);
    normalizedSet.add(normalizeRuleForDedup(row.content));
    activeIds.add(Number(row.id));
  }

  if (loadVectors && activeIds.size > 0) {
    try {
      const vecRows = conn.prepare('SELECT rowid AS id, embedding FROM memories_vec').all();
      for (const v of vecRows) {
        if (activeIds.has(Number(v.id)) && v.embedding) {
          vectors.push({ id: Number(v.id), vec: bufferToFloat32(v.embedding) });
        }
      }
    } catch (_) {}
  }

  return { exactSet, normalizedSet, vectors };
}

function findSemanticDuplicate(queryVec, vectors) {
  let bestId = null;
  let bestSim = 0;
  for (const item of vectors) {
    const sim = l2DistanceToSimilarity(queryVec, item.vec);
    if (sim > bestSim) {
      bestSim = sim;
      bestId = item.id;
    }
  }
  return bestSim >= DEDUP_THRESHOLD ? { id: bestId, similarity: bestSim.toFixed(4) } : null;
}

export async function runImportRules(rawArgs = process.argv.slice(2)) {
  const opts = parseImportRulesArgs(rawArgs);
  if (opts.help) {
    console.log('Usage: scopekeep import-rules [path] [--dry-run] [--scope=project|global] [--namespace=<ns>] [--skip-embeddings]');
    console.log('');
    console.log('  Import atomic rules and decisions from CLAUDE.md, AGENTS.md, .cursorrules,');
    console.log('  .cursor/rules/*.mdc, and .github/copilot-instructions.md with code anchors.');
    return { imported: 0, skipped: 0, anchored: 0, files: [] };
  }

  if (opts.scope !== 'project' && opts.scope !== 'global') {
    console.error(`[ERROR] Invalid --scope "${opts.scope}". Expected "project" or "global".`);
    process.exitCode = 2;
    return { imported: 0, skipped: 0, anchored: 0, files: [] };
  }

  const projectRoot = resolveWorkspaceRoot();
  const workspaceId = resolveWorkspaceId(projectRoot);
  const dbDir = getScopeKeepDir();
  const projectDbPath = getEnv('SCOPEKEEP_DB') || join(dbDir, 'workspaces', workspaceId, 'scopekeep.db');
  const globalDbPath = join(dbDir, 'global', 'scopekeep.db');

  // For --dry-run, load redactSecrets via an in-memory DB import so importing
  // src/database.js never creates ~/.scopekeep, scopekeep.db, scopekeep.key,
  // or signing keys on disk (#109).
  let dbModule;
  const prevScopeKeepDb = process.env.SCOPEKEEP_DB;
  if (opts.dryRun) {
    process.env.SCOPEKEEP_DB = ':memory:';
  }
  try {
    dbModule = await import('../src/database.js');
  } finally {
    if (opts.dryRun) {
      if (prevScopeKeepDb === undefined) delete process.env.SCOPEKEEP_DB;
      else process.env.SCOPEKEEP_DB = prevScopeKeepDb;
    }
  }

  const { redactSecrets, insertMemory, insertVector, closeDatabase } = dbModule;
  const scopesModule = opts.scope === 'global' ? await import('../src/scopes.js') : null;
  if (opts.scope === 'global') {
    scopesModule.assertGlobalAllowed('import rules into global scope');
  }

  const { files, rules } = extractRulesFromWorkspace(projectRoot, opts.targetPath);

  console.log(`[IMPORT-RULES] ScopeKeep Project Rules Importer${opts.dryRun ? ' (DRY RUN — nothing will be written)' : ''}`);
  console.log(`               Workspace: ${projectRoot}`);
  console.log(`               Scope:     ${opts.scope} (namespace: ${opts.namespace})`);

  if (files.length === 0) {
    console.log('[INFO] No project rule files found (checked CLAUDE.md, AGENTS.md, .cursorrules, .cursor/rules/*.mdc, .github/copilot-instructions.md).');
    closeDatabase();
    return { imported: 0, skipped: 0, anchored: 0, files: [] };
  }

  console.log(`               Files:     ${files.length} (${files.join(', ')})`);
  console.log(`               Rules:     ${rules.length} atomic rule(s) extracted`);
  console.log('');

  let imported = 0;
  let skipped = 0;
  let anchored = 0;
  let globalStore = null;

  try {
    let state;
    if (opts.dryRun) {
      const targetPath = opts.scope === 'global' ? globalDbPath : projectDbPath;
      state = readExistingStateReadOnly(targetPath, {
        namespace: opts.namespace,
        workspaceId,
        isGlobal: opts.scope === 'global',
        loadVectors: !opts.skipEmbeddings
      });
    } else if (opts.scope === 'global') {
      globalStore = scopesModule.getGlobalStore({ createIfMissing: true });
      state = readExistingStateFromOpenDb(globalStore.db, {
        namespace: opts.namespace,
        workspaceId,
        isGlobal: true,
        loadVectors: !opts.skipEmbeddings
      });
    } else {
      state = readExistingStateFromOpenDb(dbModule.default, {
        namespace: opts.namespace,
        workspaceId,
        isGlobal: false,
        loadVectors: !opts.skipEmbeddings
      });
    }

    for (const rule of rules) {
      // Redact secrets BEFORE printing, deduplicating, or generating embeddings (#109)
      const content = redactSecrets(rule.content);
      const rawRedacted = rule.rawText ? redactSecrets(rule.rawText) : null;
      const normalized = normalizeRuleForDedup(content);
      const anchors = opts.scope === 'project' ? rule.anchors : [];
      const anchorsJson = opts.scope === 'project' ? rule.anchorsJson : null;

      const isDuplicate =
        state.exactSet.has(content) ||
        (rawRedacted && state.exactSet.has(rawRedacted)) ||
        state.normalizedSet.has(normalized);
      if (isDuplicate) {
        console.log(`  [SKIP] Duplicate rule: "${content.slice(0, 70)}${content.length > 70 ? '...' : ''}"`);
        skipped++;
        continue;
      }

      let embeddingVec = null;
      if (!opts.skipEmbeddings) {
        try {
          embeddingVec = await generateEmbedding(content);
          const similar = findSemanticDuplicate(embeddingVec, state.vectors);
          if (similar) {
            console.log(`  [SKIP] Semantically similar to #${similar.id} (sim=${similar.similarity}): "${content.slice(0, 60)}..."`);
            skipped++;
            continue;
          }
        } catch (_) {}
      }

      const anchorNote = anchors.length > 0 ? ` [anchored: ${anchors.map(a => a.path).join(', ')}]` : '';
      if (opts.dryRun) {
        console.log(`  [DRY-RUN] Would import (${rule.source}): "${content.slice(0, 75)}${content.length > 75 ? '...' : ''}"${anchorNote}`);
        state.exactSet.add(content);
        state.normalizedSet.add(normalized);
        imported++;
        if (anchors.length > 0) anchored++;
        continue;
      }

      const provenance = {
        source_type: 'rule_import',
        source_id: rule.source || 'import-rules',
        confidence: 1.0
      };

      let id;
      if (opts.scope === 'global') {
        id = globalStore.insertMemory(content, 1.0, provenance, opts.namespace, null, 3, null);
        if (!opts.skipEmbeddings && embeddingVec) {
          globalStore.insertVector(id, embeddingVec);
        }
      } else {
        id = insertMemory(content, 1.0, provenance, opts.namespace, null, 3, anchorsJson);
        if (!opts.skipEmbeddings && embeddingVec) {
          insertVector(id, embeddingVec);
        }
      }

      state.exactSet.add(content);
      state.normalizedSet.add(normalized);
      if (embeddingVec) {
        state.vectors.push({ id, vec: embeddingVec });
      }
      if (anchors.length > 0) anchored++;
      console.log(`  [OK] Imported ${opts.scope}:${id} (${rule.source}): "${content.slice(0, 70)}${content.length > 70 ? '...' : ''}"${anchorNote}`);
      imported++;
    }

    console.log('');
    console.log(`[INFO] Rule import ${opts.dryRun ? 'dry-run ' : ''}complete: ${imported} imported, ${skipped} skipped, ${anchored} anchored.`);
    return { imported, skipped, anchored, files };
  } finally {
    if (opts.scope === 'global' && scopesModule) scopesModule.closeGlobalStore();
    closeDatabase();
  }
}

const __filename = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
  runImportRules(process.argv.slice(2)).catch(err => {
    console.error(`[ERROR] import-rules failed: ${err.message}`);
    process.exit(1);
  });
}

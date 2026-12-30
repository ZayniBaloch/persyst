#!/usr/bin/env node

/**
 * import.js — ScopeKeep Memory JSONL Import CLI (Schema v1.0 + legacy compatible)
 *
 * Imports memories from a versioned ScopeKeep JSONL export (docs/EXPORT_FORMAT.md)
 * or legacy pre-v1 JSONL export, preserving `valid_until` and `anchors`.
 *
 * Usage:
 *   scopekeep import memories.jsonl
 *   scopekeep import memories.jsonl --dry-run
 *   scopekeep import memories.jsonl --scope=project|global
 *   scopekeep import memories.jsonl --namespace=shared
 *   scopekeep import memories.jsonl --skip-embeddings
 */

import { createReadStream } from 'fs';
import { createInterface } from 'readline';
import db, {
  insertMemory,
  insertVector,
  memoryExists,
  closeDatabase
} from '../src/database.js';
import {
  assertGlobalAllowed,
  closeGlobalStore,
  getGlobalStore
} from '../src/scopes.js';
import { generateEmbedding } from '../src/embeddings.js';
import { searchHybrid } from '../src/search.js';

const args = process.argv.slice(2);
const inputFile = args.find(a => !a.startsWith('--'));
const isDryRun = args.includes('--dry-run');
const forceNamespace = (args.find(a => a.startsWith('--namespace=')) || '').slice('--namespace='.length) || null;
const forceScope = (args.find(a => a.startsWith('--scope=')) || '').slice('--scope='.length).trim().toLowerCase() || null;
const skipEmbeddings = args.includes('--skip-embeddings');
const activeOnly = args.includes('--active-only');

const DEDUP_THRESHOLD = 0.85;

if (!inputFile) {
  console.error('[ERROR] Usage: scopekeep import <file.jsonl> [--dry-run] [--scope=project|global] [--namespace=<ns>] [--skip-embeddings]');
  console.error('Example: scopekeep import memories.jsonl');
  process.exit(1);
}

if (forceScope && !['project', 'global'].includes(forceScope)) {
  console.error(`[ERROR] Invalid --scope "${forceScope}". Expected "project" or "global".`);
  process.exit(2);
}

function serializeImportedAnchors(record) {
  if (Array.isArray(record.anchors) && record.anchors.length > 0) {
    return JSON.stringify(record.anchors);
  }
  if (typeof record.code_anchors === 'string' && record.code_anchors.trim()) {
    return record.code_anchors;
  }
  return null;
}

async function main() {
  console.log(`[IMPORT] ScopeKeep Import${isDryRun ? ' (DRY RUN — nothing will be written)' : ''}`);
  console.log(`         Source: ${inputFile}`);
  if (forceScope) console.log(`         Target scope: ${forceScope}`);
  if (forceNamespace) console.log(`         Forcing namespace: "${forceNamespace}"`);
  if (skipEmbeddings) console.log('         Skipping embedding regeneration.');
  console.log('');

  if (forceScope === 'global') {
    assertGlobalAllowed('import memories into global scope');
  }

  const rl = createInterface({
    input: createReadStream(inputFile, { encoding: 'utf8' }),
    crlfDelay: Infinity
  });

  let lineNum = 0;
  let imported = 0;
  let skipped = 0;
  let errors = 0;

  let globalStore = null;
  let globalCheckStore = null;

  for await (const line of rl) {
    lineNum++;
    const trimmed = line.trim();
    if (!trimmed) continue;

    let record;
    try {
      record = JSON.parse(trimmed);
    } catch (_) {
      console.error(`  [WARN] Line ${lineNum}: Invalid JSON — skipping`);
      errors++;
      continue;
    }

    const content = record.content;
    const importance = record.importance ?? record.importance_score ?? 1.0;
    const validUntil = record.valid_until ?? null;
    const validFrom = record.valid_from ?? null;
    const targetScope = forceScope || (record.scope === 'global' ? 'global' : 'project');
    const targetNamespace = forceNamespace || record.namespace || 'shared';
    const anchorsJson = targetScope === 'project' ? serializeImportedAnchors(record) : null;

    if (!content || typeof content !== 'string' || content.trim().length === 0) {
      console.error(`  [WARN] Line ${lineNum}: Empty content — skipping`);
      errors++;
      continue;
    }

    if (activeOnly && validUntil !== null && validUntil !== undefined) {
      skipped++;
      continue;
    }

    if (targetScope === 'global') {
      assertGlobalAllowed('import global memory record');
      if (!globalCheckStore) globalCheckStore = getGlobalStore({ createIfMissing: false });
    }

    const isArchived = validUntil !== null && validUntil !== undefined;

    // --- Dedup: exact content match (for active records) ---
    if (!isArchived) {
      const exists = targetScope === 'global'
        ? Boolean(globalCheckStore && globalCheckStore.db.prepare(
            'SELECT 1 FROM memories WHERE content = ? AND namespace = ? AND valid_until IS NULL LIMIT 1'
          ).get(content, targetNamespace))
        : memoryExists(content, targetNamespace);
      if (exists) {
        console.log(`  [SKIP] Line ${lineNum}: Already exists — skipping "${content.slice(0, 60)}..."`);
        skipped++;
        continue;
      }

      // --- Dedup: semantic similarity ---
      if (!skipEmbeddings && targetScope === 'project') {
        try {
          const similar = await searchHybrid(content, 1, null, null, targetNamespace);
          if (similar.length > 0 && parseFloat(similar[0].similarity) >= DEDUP_THRESHOLD) {
            console.log(`  [SKIP] Line ${lineNum}: Semantically similar to #${similar[0].id} (sim=${similar[0].similarity}) — skipping`);
            skipped++;
            continue;
          }
        } catch (_) {}
      }
    }

    if (isDryRun) {
      console.log(`  [OK] Would import (${targetScope}): "${content.slice(0, 80)}${content.length > 80 ? '...' : ''}" → ns="${targetNamespace}"${isArchived ? ' [archived]' : ''}`);
      imported++;
      continue;
    }

    try {
      const prov = record.provenance || {
        source_type: record.source_type || 'import',
        source_id: 'scopekeep-import',
        confidence: 1.0
      };

      let id;
      if (targetScope === 'global') {
        if (!globalStore) globalStore = getGlobalStore({ createIfMissing: true });
        id = globalStore.insertMemory(content, importance, prov, targetNamespace, null, 3, null);
        if (validFrom !== null || isArchived) {
          globalStore.db.prepare(
            'UPDATE memories SET valid_from = COALESCE(?, valid_from), valid_until = ? WHERE id = ?'
          ).run(validFrom, validUntil, id);
        }
        if (!skipEmbeddings && !isArchived) {
          const embedding = await generateEmbedding(content);
          globalStore.insertVector(id, embedding);
        }
      } else {
        id = insertMemory(content, importance, prov, targetNamespace, null, 3, anchorsJson);
        if (validFrom !== null || isArchived) {
          db.prepare(
            'UPDATE memories SET valid_from = COALESCE(?, valid_from), valid_until = ? WHERE id = ?'
          ).run(validFrom, validUntil, id);
        }
        if (!skipEmbeddings && !isArchived) {
          const embedding = await generateEmbedding(content);
          insertVector(id, embedding);
        }
      }

      console.log(`  [OK] Imported ${targetScope}:${id}: "${content.slice(0, 70)}${content.length > 70 ? '...' : ''}"${isArchived ? ' [archived]' : ''}`);
      imported++;
    } catch (err) {
      console.error(`  [ERROR] Line ${lineNum}: Failed to insert — ${err.message}`);
      errors++;
    }
  }

  console.log('');
  console.log('═'.repeat(50));
  if (isDryRun) {
    console.log(`[INFO] Dry run complete: ${imported} would import, ${skipped} skipped, ${errors} errors`);
  } else {
    console.log(`[INFO] Import complete: ${imported} imported, ${skipped} skipped, ${errors} errors`);
  }
  console.log('═'.repeat(50));
}

main()
  .catch(err => {
    console.error(`[ERROR] Import crashed: ${err.message}`);
    process.exit(1);
  })
  .finally(() => {
    closeGlobalStore();
    closeDatabase();
  });

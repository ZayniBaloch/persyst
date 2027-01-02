#!/usr/bin/env node

/**
 * export.js — ScopeKeep Memory JSONL Export CLI (Schema v1.0)
 *
 * Exports memories to a versioned, portable JSONL file for backup, migration,
 * or third-party adapters (see docs/EXPORT_FORMAT.md).
 *
 * Usage:
 *   scopekeep export                                    → scopekeep-export-<timestamp>.jsonl
 *   scopekeep export memories.jsonl                     → exports to memories.jsonl
 *   scopekeep export memories.jsonl --scope=all --all   → project + global, including archived
 *   scopekeep export --namespace=shared                 → filter by namespace (+ shared)
 */

import { createWriteStream } from 'fs';
import { parseStoredAnchors } from '../src/anchors.js';
import db, { WORKSPACE_ID, closeDatabase } from '../src/database.js';
import {
  assertGlobalAllowed,
  closeGlobalStore,
  getGlobalStore,
  GLOBAL_WORKSPACE_ID,
  isSealed
} from '../src/scopes.js';

export const EXPORT_SCHEMA_VERSION = '1.0';

function parseArgs(argv) {
  const outputFile = argv.find(a => !a.startsWith('--')) || `scopekeep-export-${Date.now()}.jsonl`;
  const namespace = (argv.find(a => a.startsWith('--namespace=')) || '').slice('--namespace='.length) || null;
  const scopeRaw = (argv.find(a => a.startsWith('--scope=')) || '').slice('--scope='.length).trim().toLowerCase() || 'project';
  const includeArchived = argv.includes('--all');
  return { outputFile, namespace, scope: scopeRaw, includeArchived };
}

function queryScopeRows(conn, workspaceId, scopeLabel, { namespace, includeArchived }) {
  const conditions = ['m.workspace_id = ?'];
  const params = [workspaceId];

  if (!includeArchived) {
    conditions.push('m.valid_until IS NULL');
  }
  if (namespace) {
    conditions.push("(m.namespace = ? OR m.namespace = 'shared')");
    params.push(namespace);
  }

  const whereClause = `WHERE ${conditions.join(' AND ')}`;
  const query = `
    SELECT
      m.id,
      m.content,
      m.importance_score,
      m.namespace,
      m.created_at,
      m.last_accessed,
      m.access_count,
      m.parent_id,
      m.valid_from,
      m.valid_until,
      m.code_anchors,
      (SELECT c.new_memory_id FROM contradictions c WHERE c.old_memory_id = m.id AND COALESCE(c.status, 'superseded') = 'superseded' ORDER BY c.id DESC LIMIT 1) AS superseded_by,
      p.source_type,
      p.source_id,
      p.confidence
    FROM memories m
    LEFT JOIN provenance p ON p.memory_id = m.id
    ${whereClause}
    ORDER BY m.id ASC
  `;

  const rows = conn.prepare(query).all(...params);
  return rows.map(row => {
    const anchors = parseStoredAnchors(row.code_anchors);
    const sourceType = row.source_type || 'manual';
    return {
      schema_version: EXPORT_SCHEMA_VERSION,
      id: row.id,
      ref: `${scopeLabel}:${row.id}`,
      scope: scopeLabel,
      namespace: row.namespace || 'shared',
      content: row.content,
      importance: row.importance_score ?? 1.0,
      valid_from: row.valid_from ?? null,
      valid_until: row.valid_until ?? null,
      superseded_by: row.superseded_by ?? null,
      anchors,
      created_at: row.created_at ?? null,
      source_type: sourceType,
      // Additional metadata retained for lossless ScopeKeep-to-ScopeKeep fidelity
      parent_id: row.parent_id ?? null,
      provenance: row.source_type
        ? {
            source_type: row.source_type,
            source_id: row.source_id ?? null,
            confidence: row.confidence ?? 1.0
          }
        : null
    };
  });
}

const opts = parseArgs(process.argv.slice(2));
if (!['project', 'global', 'all'].includes(opts.scope)) {
  console.error(`[ERROR] Invalid --scope "${opts.scope}". Expected "project", "global", or "all".`);
  process.exit(2);
}

try {
  const records = [];

  if (opts.scope === 'project' || opts.scope === 'all') {
    records.push(...queryScopeRows(db, WORKSPACE_ID, 'project', opts));
  }

  if (opts.scope === 'global' || opts.scope === 'all') {
    if (opts.scope === 'global') {
      assertGlobalAllowed('export global memories');
    }
    if (!isSealed()) {
      const globalStore = getGlobalStore({ createIfMissing: false });
      if (globalStore) {
        records.push(...queryScopeRows(globalStore.db, GLOBAL_WORKSPACE_ID, 'global', opts));
      }
    }
  }

  const out = createWriteStream(opts.outputFile, { encoding: 'utf8' });
  for (const record of records) {
    out.write(JSON.stringify(record) + '\n');
  }

  await new Promise((resolve, reject) => {
    out.end((err) => {
      if (err) reject(err);
      else resolve();
    });
  });

  console.log(`[OK] Exported ${records.length} memories (schema v${EXPORT_SCHEMA_VERSION}, scope=${opts.scope}) to: ${opts.outputFile}`);
  if (opts.namespace) {
    console.log(`     Namespace filter: "${opts.namespace}" + shared`);
  }
  if (opts.includeArchived) {
    console.log('     Includes archived (superseded) memories.');
  }
} catch (err) {
  console.error(`[ERROR] Export failed: ${err.message}`);
  process.exit(1);
} finally {
  closeGlobalStore();
  closeDatabase();
}

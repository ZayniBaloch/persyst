#!/usr/bin/env node

/**
 * import-rules.js — ScopeKeep Project Rules Importer CLI (#91)
 *
 * Imports atomic rules & decisions from CLAUDE.md, AGENTS.md, .cursorrules,
 * .cursor/rules/*.mdc, and .github/copilot-instructions.md with automatic
 * code-anchor extraction for referenced repo files.
 */

import { resolve } from 'path';
import { fileURLToPath } from 'url';
import { extractRulesFromWorkspace } from '../src/rules-importer.js';
import {
  WORKSPACE_ROOT,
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

  if (opts.scope === 'global') {
    assertGlobalAllowed('import rules into global scope');
  }

  const projectRoot = WORKSPACE_ROOT || process.cwd();
  const { files, rules } = extractRulesFromWorkspace(projectRoot, opts.targetPath);

  console.log(`[IMPORT-RULES] ScopeKeep Project Rules Importer${opts.dryRun ? ' (DRY RUN — nothing will be written)' : ''}`);
  console.log(`               Workspace: ${projectRoot}`);
  console.log(`               Scope:     ${opts.scope} (namespace: ${opts.namespace})`);

  if (files.length === 0) {
    console.log('[INFO] No project rule files found (checked CLAUDE.md, AGENTS.md, .cursorrules, .cursor/rules/*.mdc, .github/copilot-instructions.md).');
    return { imported: 0, skipped: 0, anchored: 0, files: [] };
  }

  console.log(`               Files:     ${files.length} (${files.join(', ')})`);
  console.log(`               Rules:     ${rules.length} atomic rule(s) extracted`);
  console.log('');

  let imported = 0;
  let skipped = 0;
  let anchored = 0;
  const globalStore = opts.scope === 'global' && !opts.dryRun ? getGlobalStore({ createIfMissing: true }) : null;
  const globalCheckStore = opts.scope === 'global' ? getGlobalStore({ createIfMissing: false }) : null;

  try {
    for (const rule of rules) {
      const content = rule.content;
      const anchors = opts.scope === 'project' ? rule.anchors : [];
      const anchorsJson = opts.scope === 'project' ? rule.anchorsJson : null;

      const exactExists = opts.scope === 'global'
        ? Boolean(globalCheckStore && globalCheckStore.db.prepare(
            'SELECT 1 FROM memories WHERE content = ? AND namespace = ? AND valid_until IS NULL LIMIT 1'
          ).get(content, opts.namespace))
        : memoryExists(content, opts.namespace);
      if (exactExists) {
        console.log(`  [SKIP] Duplicate rule: "${content.slice(0, 70)}${content.length > 70 ? '...' : ''}"`);
        skipped++;
        continue;
      }

      if (!opts.skipEmbeddings && opts.scope === 'project') {
        try {
          const similar = await searchHybrid(content, 1, null, null, opts.namespace);
          if (similar.length > 0 && parseFloat(similar[0].similarity) >= DEDUP_THRESHOLD) {
            console.log(`  [SKIP] Semantically similar to #${similar[0].id} (sim=${similar[0].similarity}): "${content.slice(0, 60)}..."`);
            skipped++;
            continue;
          }
        } catch (_) {}
      }

      const anchorNote = anchors.length > 0 ? ` [anchored: ${anchors.map(a => a.path).join(', ')}]` : '';
      if (opts.dryRun) {
        console.log(`  [DRY-RUN] Would import (${rule.source}): "${content.slice(0, 75)}${content.length > 75 ? '...' : ''}"${anchorNote}`);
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
        if (!opts.skipEmbeddings) {
          const vec = await generateEmbedding(content);
          globalStore.insertVector(id, vec);
        }
      } else {
        id = insertMemory(content, 1.0, provenance, opts.namespace, null, 3, anchorsJson);
        if (!opts.skipEmbeddings) {
          const vec = await generateEmbedding(content);
          insertVector(id, vec);
        }
      }

      if (anchors.length > 0) anchored++;
      console.log(`  [OK] Imported ${opts.scope}:${id} (${rule.source}): "${content.slice(0, 70)}${content.length > 70 ? '...' : ''}"${anchorNote}`);
      imported++;
    }

    console.log('');
    console.log(`[INFO] Rule import ${opts.dryRun ? 'dry-run ' : ''}complete: ${imported} imported, ${skipped} skipped, ${anchored} anchored.`);
    return { imported, skipped, anchored, files };
  } finally {
    if (opts.scope === 'global') closeGlobalStore();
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

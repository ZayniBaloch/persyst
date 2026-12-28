#!/usr/bin/env node

/**
 * ScopeKeep privacy controls.
 *
 * Usage:
 *   scopekeep privacy-export [output.json] [--include-global]
 *   scopekeep purge-workspace --confirm=<workspace-id>
 *   scopekeep purge-global --confirm=global
 */

import { writeFileSync } from 'fs';
import {
  WORKSPACE_ID,
  closeDatabase,
  exportWorkspaceData,
  purgeWorkspaceData
} from '../src/database.js';
import {
  exportGlobalData,
  purgeGlobalData,
  resolveWorkspaceMode
} from '../src/scopes.js';

function getConfirmation(args) {
  const inline = args.find(arg => arg.startsWith('--confirm='));
  if (inline) return inline.slice('--confirm='.length);
  const index = args.indexOf('--confirm');
  return index >= 0 ? args[index + 1] : null;
}

export async function runPrivacyCommand(command, args = process.argv.slice(3)) {
  try {
    if (command === 'privacy-export') {
      const includeGlobal = args.includes('--include-global');
      const output = args.find(arg => !arg.startsWith('--')) ||
        `scopekeep-workspace-export-${Date.now()}.json`;
      const modeInfo = resolveWorkspaceMode();
      const payload = exportWorkspaceData();
      payload.mode = modeInfo.mode;

      if (includeGlobal) {
        payload.global = exportGlobalData();
      }

      writeFileSync(output, `${JSON.stringify(payload, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600
      });
      console.log(`[OK] Exported complete workspace data to: ${output}`);
      console.log(`     Workspace: ${payload.workspace_id} (mode: ${modeInfo.mode})`);
      console.log(`     Memories: ${payload.counts.memories}`);
      if (includeGlobal && payload.global) {
        console.log(`     Global memories: ${payload.global.counts.memories}`);
      }
      return payload;
    }

    if (command === 'purge-workspace') {
      const confirmation = getConfirmation(args);
      if (confirmation !== WORKSPACE_ID) {
        throw new Error(
          `Destructive purge refused. Re-run with --confirm=${WORKSPACE_ID}`
        );
      }
      const result = purgeWorkspaceData();
      console.log(`[OK] Workspace purge verified: ${result.workspace_id}`);
      console.log(`     Deleted memories: ${result.before.memories}`);
      console.log(`     Secure delete: ${result.secure_delete ? 'enabled' : 'unavailable'}`);
      console.log(`     WAL checkpoint: ${result.wal_checkpointed ? 'complete' : 'in-memory database'}`);
      console.log('     Note: Global user memories were not touched (use `scopekeep purge-global --confirm=global` if needed).');
      return result;
    }

    if (command === 'purge-global') {
      const confirmation = getConfirmation(args);
      if (confirmation !== 'global') {
        throw new Error(
          'Destructive global purge refused. Re-run with --confirm=global'
        );
      }
      const result = purgeGlobalData();
      console.log('[OK] Global memory layer purge verified');
      console.log(`     Deleted memories: ${result.before.memories}`);
      console.log(`     Secure delete: ${result.secure_delete ? 'enabled' : 'unavailable'}`);
      console.log(`     WAL checkpoint: ${result.wal_checkpointed ? 'complete' : 'in-memory or not yet created'}`);
      return result;
    }

    throw new Error(`Unknown privacy command: ${command}`);
  } finally {
    closeDatabase();
  }
}

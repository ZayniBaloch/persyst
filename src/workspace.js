/**
 * workspace.js — Workspace identity helpers that do not open SQLite.
 *
 * CLI commands such as `init --help` and editor config writers need a stable
 * workspace id without loading native addons or creating database files.
 */

import { realpathSync } from 'fs';
import { resolve } from 'path';
import { createHash } from 'crypto';
import { getEnv } from './env.js';

export function canonicalizeWorkspaceRoot(inputPath) {
  const resolved = resolve(inputPath || process.cwd());
  let canonical = resolved;
  try { canonical = realpathSync.native(resolved); } catch (_) { /* The configured path may not exist yet. */ }
  canonical = canonical.replace(/\\/g, '/').replace(/\/$/, '');
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
}

export function computeWorkspaceId(workspaceRoot) {
  const canonical = canonicalizeWorkspaceRoot(workspaceRoot);
  return `ws_${createHash('sha256').update(canonical).digest('hex').slice(0, 20)}`;
}

export function resolveWorkspaceRoot(env = process.env) {
  return canonicalizeWorkspaceRoot(
    getEnv('SCOPEKEEP_WORKSPACE_ROOT', undefined, env) || process.cwd()
  );
}

export function resolveWorkspaceId(workspaceRoot = resolveWorkspaceRoot(), env = process.env) {
  return getEnv('SCOPEKEEP_WORKSPACE_ID', undefined, env) || computeWorkspaceId(workspaceRoot);
}

/**
 * Detect the unit-test runtime without treating ordinary paths that merely
 * contain the substring "test" as tests. The old heuristic sent production
 * workspaces named like `my-test-app` to an in-memory database.
 */
export function isTestRuntime(env = process.env, argv = process.argv) {
  if (env.NODE_ENV === 'test') return true;
  const entry = String(argv[1] || '').replace(/\\/g, '/');
  return /(?:^|\/)test\/(?:[^/]+\.js)$/.test(entry);
}

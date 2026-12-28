#!/usr/bin/env node

import { accessSync, constants, existsSync, readFileSync } from 'fs';
import { homedir } from 'os';
import { join, resolve } from 'path';
import db, {
  ACTIVE_DATABASE_PATH,
  DATABASE_ENCRYPTION_STATUS,
  WORKSPACE_ID,
  WORKSPACE_ROOT,
  closeDatabase,
  isDatabaseOpen
} from '../src/database.js';
import { computeWorkspaceSavings } from '../src/metrics.js';
import { getGlobalStatusSummary, resolveWorkspaceMode } from '../src/scopes.js';
import { isEnvEnabled } from '../src/env.js';
import { isScopeKeepHookCommand, matcherAllowsCompact } from './setup.js';
import { createRequire } from 'module';
import {
  formatCliDatabaseError,
  probeNativeSqliteAddon,
  probeNodeSqlite
} from '../src/sqlite-compat.js';

const ROOT_PACKAGE = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '..', 'package.json'), 'utf8')
);
const SCOPED_PACKAGE_NAME = ROOT_PACKAGE.name;
const PINNED_PACKAGE_SPEC = `${SCOPED_PACKAGE_NAME}@${ROOT_PACKAGE.version}`;

function isPinnedSemverSpec(spec, packageName) {
  const prefix = `${packageName}@`;
  if (!spec.startsWith(prefix)) return false;
  const versionPart = spec.slice(prefix.length);
  return /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(versionPart);
}

function nodeVersionSupported() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  return major > 20 || (major === 20 && minor >= 19);
}

export function inspectVSCodeConfig(workspaceRoot = WORKSPACE_ROOT) {
  const configPath = join(workspaceRoot, '.vscode', 'mcp.json');
  if (!existsSync(configPath)) {
    return { configured: false, valid: false, path: configPath, reason: 'not found' };
  }

  try {
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    const server = config?.servers?.scopekeep;
    if (!server) return { configured: false, valid: false, path: configPath, reason: 'scopekeep server missing' };

    const portableRoot = server.env?.SCOPEKEEP_WORKSPACE_ROOT === '${workspaceFolder}';
    const base = {
      configured: true,
      path: configPath,
      transport: server.type || 'stdio',
      command: server.command,
      args: server.args || [],
      portable_root: portableRoot,
    };

    // A config that points at a nonexistent server must FAIL doctor, not pass.
    const command = String(server.command || '');
    const args = Array.isArray(server.args) ? server.args.map(String) : [];
    if (!command) {
      return { ...base, valid: false, reason: 'missing command; re-run `scopekeep init --mcp=vscode`' };
    }
    if (/(^|[\\/])node(\.exe)?$/i.test(command)) {
      const target = (args[0] || '').replaceAll('${workspaceFolder}', workspaceRoot);
      if (!target || !existsSync(target)) {
        return { ...base, valid: false, reason: `server entry does not exist: ${args[0] || '(none)'}; re-run \`scopekeep init --mcp=vscode\`` };
      }
      return { ...base, valid: true };
    }
    if (/(^|[\\/])npx(\.cmd|\.exe)?$/i.test(command)) {
      const scopedPkg = args.find(a => a === SCOPED_PACKAGE_NAME || a.startsWith(`${SCOPED_PACKAGE_NAME}@`));
      if (scopedPkg) {
        if (!isPinnedSemverSpec(scopedPkg, SCOPED_PACKAGE_NAME)) {
          return {
            ...base,
            valid: false,
            reason: `unpinned package "${scopedPkg}" auto-upgrades on every start; pin ${PINNED_PACKAGE_SPEC} by re-running \`npx -y ${PINNED_PACKAGE_SPEC} init --mcp=vscode\``
          };
        }
        return { ...base, valid: true };
      }

      const legacyPkg = args.find(a => a === 'scopekeep' || a.startsWith('scopekeep@'));
      if (legacyPkg) {
        return {
          ...base,
          valid: false,
          reason: `legacy unscoped package "${legacyPkg}"; migrate to ${PINNED_PACKAGE_SPEC} by re-running \`npx -y ${PINNED_PACKAGE_SPEC} init --mcp=vscode\``
        };
      }

      return {
        ...base,
        valid: false,
        reason: `npx config does not launch ${SCOPED_PACKAGE_NAME}; re-run \`npx -y ${PINNED_PACKAGE_SPEC} init --mcp=vscode\``
      };
    }
    if (/(^|[\\/])scopekeep(\.cmd|\.exe)?$/i.test(command)) {
      return { ...base, valid: true };
    }
    return { ...base, valid: false, reason: `unrecognized server command "${command}"; re-run \`scopekeep init --mcp=vscode\`` };
  } catch (error) {
    return { configured: false, valid: false, path: configPath, reason: `invalid JSON: ${error.message}` };
  }
}

export function inspectClaudeHooks(homeDir = homedir()) {
  const settingsPath = join(homeDir, '.claude', 'settings.json');
  if (!existsSync(settingsPath)) {
    return {
      configured: false,
      compaction_ready: false,
      has_legacy_post_compact: false,
      path: settingsPath,
      reason: 'not found (run `scopekeep setup` if you use Claude Code)'
    };
  }

  try {
    const settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
    const sessionStartGroups = Array.isArray(settings?.hooks?.SessionStart)
      ? settings.hooks.SessionStart
      : [];
    const postCompactGroups = Array.isArray(settings?.hooks?.PostCompact)
      ? settings.hooks.PostCompact
      : [];

    const hasSessionStart = sessionStartGroups.some(group =>
      Array.isArray(group?.hooks) && group.hooks.some(h => isScopeKeepHookCommand(h?.command))
    );
    const compactionReady = sessionStartGroups.some(group =>
      matcherAllowsCompact(group?.matcher) &&
      Array.isArray(group?.hooks) &&
      group.hooks.some(h => isScopeKeepHookCommand(h?.command))
    );
    const hasLegacyPostCompact = postCompactGroups.some(group =>
      Array.isArray(group?.hooks) && group.hooks.some(h => isScopeKeepHookCommand(h?.command))
    );

    if (compactionReady) {
      return {
        configured: true,
        compaction_ready: true,
        has_legacy_post_compact: hasLegacyPostCompact,
        path: settingsPath,
        reason: hasLegacyPostCompact
          ? 'SessionStart registered for compaction (legacy PostCompact entry present; re-run `scopekeep setup` to clean up)'
          : 'SessionStart registered (covers startup and source="compact")'
      };
    }

    if (hasSessionStart) {
      return {
        configured: true,
        compaction_ready: false,
        has_legacy_post_compact: hasLegacyPostCompact,
        path: settingsPath,
        reason: 'SessionStart matcher excludes "compact"; re-run `scopekeep setup` for compaction re-injection'
      };
    }

    if (hasLegacyPostCompact) {
      return {
        configured: true,
        compaction_ready: false,
        has_legacy_post_compact: true,
        path: settingsPath,
        reason: 'only legacy PostCompact is registered (cannot inject context); re-run `scopekeep setup`'
      };
    }

    return {
      configured: false,
      compaction_ready: false,
      has_legacy_post_compact: false,
      path: settingsPath,
      reason: 'ScopeKeep SessionStart hook not registered; run `scopekeep setup`'
    };
  } catch (error) {
    return {
      configured: false,
      compaction_ready: false,
      has_legacy_post_compact: false,
      path: settingsPath,
      reason: `invalid JSON: ${error.message}`
    };
  }
}

export function collectStatus() {
  const modeInfo = resolveWorkspaceMode();
  const globalInfo = getGlobalStatusSummary();
  const memoryCounts = db.prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN valid_until IS NULL THEN 1 ELSE 0 END) AS active,
      SUM(CASE WHEN valid_until IS NOT NULL THEN 1 ELSE 0 END) AS archived
    FROM memories
    WHERE workspace_id = ?
  `).get(WORKSPACE_ID);

  return {
    version: JSON.parse(
      readFileSync(resolve(import.meta.dirname, '..', 'package.json'), 'utf8')
    ).version,
    mode: modeInfo.mode,
    mode_source: modeInfo.source,
    mode_detail: modeInfo.detail,
    sealed: modeInfo.sealed,
    workspace_root: WORKSPACE_ROOT,
    workspace_id: WORKSPACE_ID,
    database: ACTIVE_DATABASE_PATH,
    database_encryption: DATABASE_ENCRYPTION_STATUS,
    memories: {
      total: Number(memoryCounts.total || 0),
      active: Number(memoryCounts.active || 0),
      archived: Number(memoryCounts.archived || 0)
    },
    global: globalInfo,
    embeddings: (() => { try { createRequire(import.meta.url).resolve('@huggingface/transformers'); return 'semantic (optional package installed)'; } catch { return 'lightweight (default; opt in: npm install @huggingface/transformers)'; } })(),
    capture: isEnvEnabled('SCOPEKEEP_CAPTURE_ENABLED') ? 'enabled' : 'off',
    http_gateway: isEnvEnabled('SCOPEKEEP_HTTP_ENABLED') ? 'enabled' : 'off',
    vscode: inspectVSCodeConfig(),
    claude_hooks: inspectClaudeHooks()
  };
}

export function runStatus() {
  try {
    const status = collectStatus();
    console.log('');
    console.log(`ScopeKeep ${status.version}`);
    console.log(`Mode:         ${status.mode} (${status.mode_detail})`);
    console.log(`Workspace:    ${status.workspace_root}`);
    console.log(`Workspace ID: ${status.workspace_id}`);
    console.log(`Database:     ${status.database}`);
    console.log(`Encryption:   ${status.database_encryption.enabled ? `enabled (${status.database_encryption.key_source})` : 'disabled'}`);
    console.log(`Memories:     ${status.memories.active} active, ${status.memories.archived} archived`);
    if (status.sealed) {
      console.log('Global DB:    disabled (sealed mode)');
    } else if (status.global.disabled_by_db_override) {
      console.log('Global DB:    disabled (explicit SCOPEKEEP_DB/PERSYST_DB override without SCOPEKEEP_GLOBAL_DB)');
    } else if (status.global.exists) {
      console.log(`Global DB:    ${status.global.path} (${status.global.active} active, ${status.global.archived} archived)`);
    } else {
      console.log(`Global DB:    ${status.global.path} (not yet created; 0 memories)`);
    }
    try {
      const roi = computeWorkspaceSavings({ workspaceRoot: WORKSPACE_ROOT });
      console.log(`Token ROI:    ${roi.verdict_label} (${roi.retrieval.combined_saved_tokens.toLocaleString('en-US')} tok saved · rules ${roi.rules_context.injected_tokens} tok/turn)`);
    } catch (_) {}
    console.log(`Embeddings:   ${status.embeddings}`);
    console.log(`Capture:      ${status.capture}`);
    console.log(`HTTP gateway: ${status.http_gateway}`);
    console.log(`VS Code MCP:  ${status.vscode.configured && status.vscode.valid ? 'configured' : status.vscode.configured ? `broken (${status.vscode.reason})` : `not configured (${status.vscode.reason})`}`);
    console.log(`Claude hooks: ${status.claude_hooks.compaction_ready ? 'configured (SessionStart + compaction)' : status.claude_hooks.configured ? `incomplete (${status.claude_hooks.reason})` : `not configured (${status.claude_hooks.reason})`}`);
    console.log('');
    return status;
  } catch (err) {
    console.error(formatCliDatabaseError(err));
    process.exitCode = 1;
    return null;
  } finally {
    closeDatabase();
  }
}

export function runDoctor() {
  let failures = 0;
  let warnings = 0;
  const report = [];

  const check = (label, passed, detail, severity = 'error') => {
    const state = passed ? 'PASS' : severity === 'warning' ? 'WARN' : 'FAIL';
    report.push({ label, state, detail });
    if (!passed && severity === 'warning') warnings += 1;
    if (!passed && severity !== 'warning') failures += 1;
  };

  try {
    check('Node.js', nodeVersionSupported(), `v${process.versions.node}; requires >=20.19`);

    const nativeProbe = probeNativeSqliteAddon();
    const nodeSqliteProbe = probeNodeSqlite();
    if (nativeProbe.ok) {
      check('Native SQLite', true, `better-sqlite3-multiple-ciphers loaded for ${process.version}`);
    } else {
      check(
        'Native SQLite',
        false,
        nativeProbe.abiMismatch
          ? `ABI mismatch for NODE_MODULE_VERSION ${process.versions.modules}; ${nodeSqliteProbe.ok ? 'built-in node:sqlite fallback is available for unencrypted databases' : 'no fallback driver is available'}. Use Node.js 20/22/24 LTS or rebuild better-sqlite3-multiple-ciphers.`
          : `native addon failed to load (${nativeProbe.error?.message || nativeProbe.error})`,
        nodeSqliteProbe.ok ? 'warning' : 'error'
      );
    }

    const modeInfo = resolveWorkspaceMode();
    let globalInfo = { disabled_by_db_override: false, path: null, active: 0 };
    try {
      globalInfo = getGlobalStatusSummary();
      check(
        'Memory mode',
        true,
        modeInfo.sealed
          ? `sealed (${modeInfo.detail}; global layer disabled)`
          : globalInfo.disabled_by_db_override
            ? `shared (${modeInfo.detail}; global layer disabled by explicit DB override)`
            : `shared (${modeInfo.detail}; global DB: ${globalInfo.path}, ${globalInfo.active} active)`
      );
    } catch (err) {
      check('Memory mode', false, formatCliDatabaseError(err));
    }

    let writable = true;
    try { accessSync(WORKSPACE_ROOT, constants.R_OK | constants.W_OK); } catch (_) { writable = false; }
    check('Workspace access', writable, WORKSPACE_ROOT);

    try {
      const integrity = db.pragma('quick_check', { simple: true });
      check('SQLite integrity', integrity === 'ok', String(integrity));
      check(
        'Database encryption',
        DATABASE_ENCRYPTION_STATUS.enabled,
        DATABASE_ENCRYPTION_STATUS.enabled
          ? `enabled (${DATABASE_ENCRYPTION_STATUS.key_source})`
          : (DATABASE_ENCRYPTION_STATUS.fallback_reason
            ? 'disabled because the native SQLCipher addon is unavailable'
            : 'disabled by configuration'),
        'warning'
      );
    } catch (err) {
      check('SQLite integrity', false, formatCliDatabaseError(err));
      check('Database encryption', false, 'database could not be opened', 'warning');
    }

    const vscode = inspectVSCodeConfig();
    // Missing config is a warning (other editors may be in use); a present
    // but broken config is a blocking failure.
    check(
      'VS Code MCP',
      vscode.configured && vscode.valid,
      vscode.configured && vscode.valid
        ? vscode.path
        : `${vscode.path}: ${vscode.reason}`,
      vscode.configured ? 'error' : 'warning'
    );
    if (vscode.configured) {
      check(
        'Portable boundary',
        vscode.portable_root,
        vscode.portable_root ? '${workspaceFolder}' : 'SCOPEKEEP_WORKSPACE_ROOT is not portable',
        'warning'
      );
    }

    const claudeHooks = inspectClaudeHooks();
    check(
      'Claude compaction',
      claudeHooks.compaction_ready,
      claudeHooks.compaction_ready
        ? `${claudeHooks.path} (${claudeHooks.reason})`
        : `${claudeHooks.path}: ${claudeHooks.reason}`,
      'warning'
    );

    const captureEnabled = isEnvEnabled('SCOPEKEEP_CAPTURE_ENABLED');
    check(
      'Transcript capture',
      !captureEnabled,
      captureEnabled ? 'explicitly enabled' : 'off by default',
      'warning'
    );

    console.log('');
    console.log('ScopeKeep doctor');
    for (const item of report) {
      console.log(`${item.state.padEnd(4)}  ${item.label.padEnd(20)} ${item.detail}`);
    }
    console.log('');
    console.log(failures === 0
      ? `Ready${warnings ? ` with ${warnings} warning(s)` : ''}.`
      : `${failures} blocking check(s) failed.`);
    console.log('');

    if (failures > 0) process.exitCode = 1;
    return { failures, warnings, report };
  } catch (err) {
    console.error(formatCliDatabaseError(err));
    process.exitCode = 1;
    return { failures: 1, warnings: 0, report: [] };
  } finally {
    if (isDatabaseOpen()) closeDatabase();
    else closeDatabase();
  }
}

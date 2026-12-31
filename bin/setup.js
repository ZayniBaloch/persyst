#!/usr/bin/env node

/**
 * scopekeep-setup — One-command installer for ScopeKeep Claude Code hooks
 * 
 * Usage:
 *   npx -y @zainbaluch/scopekeep@3.0.0-alpha.4 setup
 * 
 * What it does:
 *   1. Copies persyst-hook.js to ~/.scopekeep/hooks/
 *   2. Creates or merges ~/.claude/settings.json with hook registrations
 *      (SessionStart with empty matcher covers startup, resume, clear, and compact)
 *   3. Prints success message with instructions
 * 
 * Design:
 *   - Non-destructive: merges with existing settings, never overwrites
 *   - Cross-platform: works on Windows, macOS, and Linux
 *   - Idempotent: safe to run multiple times
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync, realpathSync } from 'fs';
import { join, resolve, dirname } from 'path';
import { homedir } from 'os';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ============================================================
// PATHS
// ============================================================

function resolvePaths(homeDir = homedir()) {
  const scopekeepDir = process.env.SCOPEKEEP_DIR || process.env.PERSYST_DIR || join(homeDir, '.scopekeep');
  const scopekeepHooksDir = join(scopekeepDir, 'hooks');
  const hookDest = join(scopekeepHooksDir, 'persyst-hook.js');
  const claudeDir = join(homeDir, '.claude');
  const claudeSettings = join(claudeDir, 'settings.json');
  return { scopekeepDir, scopekeepHooksDir, hookDest, claudeDir, claudeSettings };
}

// Source hook file — shipped with the npm package
const HOOK_SOURCE = resolve(__dirname, '..', 'hooks', 'persyst-hook.js');

// ============================================================
// HOOK CONFIGURATION
// ============================================================

export function formatHookCommand(hookDest, nodePath = process.execPath) {
  return `"${nodePath}" "${hookDest}"`;
}

export function buildHookConfig(hookDest, nodePath = process.execPath) {
  const hookEntry = {
    type: 'command',
    command: formatHookCommand(hookDest, nodePath)
  };

  return {
    // Empty matcher matches all SessionStart sources including "startup", "resume",
    // "clear", and "compact" (required for post-compaction context re-injection).
    SessionStart: [
      {
        matcher: '',
        hooks: [{ ...hookEntry }]
      }
    ],
    UserPromptSubmit: [
      {
        matcher: '',
        hooks: [{ ...hookEntry, timeout: 10 }]
      }
    ],
    Stop: [
      {
        matcher: '',
        hooks: [{ ...hookEntry }]
      }
    ]
  };
}

export const HOOK_CONFIG = buildHookConfig(resolvePaths().hookDest);

// ============================================================
// HELPERS
// ============================================================

function ensureDir(dir) {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

function readJsonFile(filePath) {
  try {
    const raw = readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export function isScopeKeepHookCommand(command) {
  return typeof command === 'string' && (
    command.includes('persyst-hook') || command.includes('scopekeep-hook')
  );
}

/**
 * Returns true if a Claude Code SessionStart matcher string will fire for
 * source === "compact". An omitted, empty, or "*" matcher matches all sources.
 */
export function matcherAllowsCompact(matcher) {
  if (matcher === undefined || matcher === null) return true;
  const trimmed = String(matcher).trim();
  if (trimmed === '' || trimmed === '*') return true;
  try {
    return new RegExp(trimmed).test('compact');
  } catch {
    return trimmed === 'compact';
  }
}

/**
 * Merge ScopeKeep hook entries into existing settings.
 * Does NOT overwrite existing hooks — appends ScopeKeep entries if not already present.
 * Ensures SessionStart covers source === "compact" for compaction survival and cleans
 * up obsolete ScopeKeep-only PostCompact entries without touching user hooks.
 */
export function mergeHookSettings(existing, hookDest = resolvePaths().hookDest, nodePath = process.execPath) {
  const settings = { ...existing, hooks: { ...(existing?.hooks || {}) } };
  const hookConfig = buildHookConfig(hookDest, nodePath);

  for (const [eventName, hookGroups] of Object.entries(hookConfig)) {
    const currentGroups = Array.isArray(settings.hooks[eventName])
      ? [...settings.hooks[eventName]]
      : [];

    const hasScopeKeepHook = currentGroups.some(group =>
      Array.isArray(group?.hooks) && group.hooks.some(h => isScopeKeepHookCommand(h?.command))
    );

    if (!hasScopeKeepHook) {
      currentGroups.push(...hookGroups);
    } else if (eventName === 'SessionStart') {
      // If a ScopeKeep SessionStart hook already exists but its matcher excludes
      // "compact" (e.g. matcher: "startup"), add a dedicated "compact" matcher entry.
      const coversCompact = currentGroups.some(group =>
        matcherAllowsCompact(group?.matcher) &&
        Array.isArray(group?.hooks) &&
        group.hooks.some(h => isScopeKeepHookCommand(h?.command))
      );
      if (!coversCompact) {
        currentGroups.push({
          matcher: 'compact',
          hooks: [{ type: 'command', command: formatHookCommand(hookDest, nodePath) }]
        });
      }
    }

    settings.hooks[eventName] = currentGroups;
  }

  // Remove obsolete ScopeKeep-only PostCompact entries (PostCompact cannot inject
  // additionalContext in Claude Code; SessionStart source="compact" replaces it).
  if (Array.isArray(settings.hooks.PostCompact)) {
    const remaining = [];
    for (const group of settings.hooks.PostCompact) {
      if (!Array.isArray(group?.hooks)) {
        remaining.push(group);
        continue;
      }
      const nonScopeKeepHooks = group.hooks.filter(h => !isScopeKeepHookCommand(h?.command));
      if (nonScopeKeepHooks.length > 0) {
        remaining.push({ ...group, hooks: nonScopeKeepHooks });
      }
    }
    if (remaining.length > 0) {
      settings.hooks.PostCompact = remaining;
    } else {
      delete settings.hooks.PostCompact;
    }
  }

  return settings;
}

// ============================================================
// MAIN
// ============================================================

export function runSetup({ homeDir = homedir(), quiet = false } = {}) {
  const log = quiet ? () => {} : console.log;
  const { scopekeepDir, scopekeepHooksDir, hookDest, claudeDir, claudeSettings } = resolvePaths(homeDir);

  log('');
  log('  ScopeKeep — Claude Code Hook Setup');
  log('  ════════════════════════════════════');
  log('');

  // Step 1: Verify hook source exists
  if (!existsSync(HOOK_SOURCE)) {
    console.error(`  [ERROR] Hook source not found at: ${HOOK_SOURCE}`);
    console.error('          Make sure you are running this from the scopekeep package.');
    process.exit(1);
  }

  // Step 2: Copy and template hook file to ~/.scopekeep/hooks/
  log('  [1/2] Installing and templating hook script...');
  ensureDir(scopekeepHooksDir);
  const INDEX_PATH = resolve(__dirname, '..', 'index.js');
  const WORKER_PATH = resolve(__dirname, '..', 'bin', 'extract-worker.js');
  const binDir = dirname(process.execPath);
  let npxCliPath = '';
  for (const candidate of [
    resolve(binDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    resolve(binDir, '..', 'libexec', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    resolve(binDir, 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    resolve(binDir, '..', 'node_modules', 'npm', 'bin', 'npx-cli.js')
  ]) {
    if (existsSync(candidate)) {
      npxCliPath = candidate;
      break;
    }
  }
  const isTransientNpx = /[\\/]_npx[\\/]/i.test(INDEX_PATH);
  const bakedIndexPath = isTransientNpx && npxCliPath
    ? ''
    : INDEX_PATH.replace(/\\/g, '/');
  let packageSpec = '@zainbaluch/scopekeep@alpha';
  try {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '..', 'package.json'), 'utf8'));
    if (pkg?.name && pkg?.version) packageSpec = `${pkg.name}@${pkg.version}`;
  } catch { /* fallback to @alpha */ }

  let hookContent = readFileSync(HOOK_SOURCE, 'utf8');
  hookContent = hookContent.replaceAll('{{PERSYST_INDEX_PATH}}', bakedIndexPath);
  hookContent = hookContent.replaceAll('{{PERSYST_WORKER_PATH}}', WORKER_PATH.replace(/\\/g, '/'));
  hookContent = hookContent.replaceAll('{{PERSYST_PACKAGE_SPEC}}', packageSpec);
  hookContent = hookContent.replaceAll('{{PERSYST_NPX_CLI_PATH}}', npxCliPath.replace(/\\/g, '/'));
  writeFileSync(hookDest, hookContent, 'utf8');
  writeFileSync(join(scopekeepHooksDir, 'package.json'), JSON.stringify({ type: 'module' }, null, 2) + '\n', 'utf8');
  log(`        [OK] Copied & templated to ${hookDest}`);

  // Step 3: Merge into ~/.claude/settings.json
  log('');
  log('  [2/2] Configuring Claude Code...');
  ensureDir(claudeDir);

  const existingSettings = readJsonFile(claudeSettings);
  const mergedSettings = mergeHookSettings(existingSettings, hookDest);

  writeFileSync(claudeSettings, JSON.stringify(mergedSettings, null, 2) + '\n', 'utf8');
  log(`        [OK] Updated ${claudeSettings}`);

  // Step 4: Print success
  log('');
  log('  ════════════════════════════════════');
  log('  [OK] Setup complete!');
  log('');
  log('  ScopeKeep will now automatically:');
  log('    • Load your stored memories when Claude Code starts');
  log('    • Re-inject governed memories after /compact (SessionStart source="compact")');
  log('    • Search for relevant context on every prompt');
  log('    • Index your git commits into the memory database');
  log('');
  log('  [INFO] Restart Claude Code to activate the hooks.');
  log('');
  log(`  Memory database: ${join(scopekeepDir, 'workspaces', '<workspace-id>', 'scopekeep.db')}`);
  log(`  Hook script:     ${hookDest}`);
  log(`  Claude settings: ${claudeSettings}`);
  log('');

  return { hookDest, claudeSettings, mergedSettings };
}

function isExecutedDirectly() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(__filename);
  } catch {
    return resolve(process.argv[1]) === __filename;
  }
}

if (isExecutedDirectly()) {
  runSetup();
}

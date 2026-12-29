#!/usr/bin/env node

/**
 * ScopeKeep workspace rules generator and editor configuration builder.
 * 
 * Usage:
 *   npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init
 *   npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp vscode,cursor
 *   npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=vscode,cursor
 * 
 * What it does:
 *   1. Safely creates or appends system instructions to `.cursorrules` and `.windsurfrules`
 *   2. Creates a general `.scopekeeprules.md` workspace guide
 *   3. Configures Git post-commit hook for auto-ingestion
 *   4. Generates cryptographic Ed25519 keys for signed retrieval evidence
 *   5. Detects and configures VS Code, Cursor, Aider, Claude Code, and Continue
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync, copyFileSync, statSync, realpathSync } from 'fs';
import { join, resolve, dirname, basename, win32 as win32Path, posix as posixPath } from 'path';
import { createRequire } from 'module';
import { homedir } from 'os';
import { fileURLToPath } from 'url';
import { execSync, spawnSync } from 'child_process';
import { initializeKeys } from '../src/attestation.js';
import { updateWorkspaceRules } from '../src/rules-updater.js';
import { autoRepoIngest } from '../src/repo-ingest.js';
import { getScopeKeepDir } from '../src/paths.js';
import { ensurePrivateDir } from '../src/fs-secure.js';
import { computeWorkspaceId } from '../src/workspace.js';
import { formatCliDatabaseError } from '../src/sqlite-compat.js';
import {
  getRepoConfigPath,
  getWorkspaceSettingsPath,
  writeWorkspaceSealedSetting
} from '../src/scopes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const CONFIG_DIR = getScopeKeepDir();

// Generated configs pin the exact package name and version that generated them,
// so an MCP client never silently auto-upgrades to a different release.
const PACKAGE_META = JSON.parse(
  readFileSync(join(__dirname, '..', 'package.json'), 'utf8')
);
export const PACKAGE_NAME = PACKAGE_META.name;
export const PACKAGE_VERSION = PACKAGE_META.version;
export const PINNED_PACKAGE = `${PACKAGE_NAME}@${PACKAGE_VERSION}`;

const VALID_EDITORS = ['vscode', 'vs-code', 'cursor', 'aider', 'claude-code', 'claude-desktop', 'claude', 'continue', 'gemini'];

// Back up an existing file before modifying it. Returns the backup path or null.
export function backupFile(filePath) {
  if (!existsSync(filePath)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = `${filePath}.scopekeep-backup-${stamp}`;
  copyFileSync(filePath, backupPath);
  console.log(`     [BACKUP] ${filePath} -> ${backupPath}`);
  return backupPath;
}

function writeFileWithBackup(filePath, content, options) {
  if (existsSync(filePath) && readFileSync(filePath, 'utf8') !== content) {
    backupFile(filePath);
  }
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, options);
}

// ============================================================
// SYSTEM INSTRUCTION CONTENT
// ============================================================

const INSTRUCTION_HEADER = '# ScopeKeep Memory Integration';

const RULE_CONTENT = `
${INSTRUCTION_HEADER}
You are integrated with ScopeKeep, a local-first MCP memory server that stores user preferences, project guidelines, context, and decisions.

## Active Context (CRITICAL)
Always check this section first before making any tool calls. If the information you need is already listed here, do NOT call search_memories or get_optimized_context (this saves token budget and avoids roundtrips).
<!-- PERSYST_CONTEXT_START -->
<!-- PERSYST_CONTEXT_END -->

## Proactive Memory Retrieval
- If the required context is NOT found in the Active Context section above, invoke the \`scopekeep\` MCP server's \`search_memories\` or \`get_optimized_context\` tool.
- Extract relevant search terms from the user's prompt (e.g. if the user says "update the database schema", query "database", "schema", "sqlite", "table").
- Provide your agent name (e.g. \`cursor-agent\`, \`roo-code\`, \`antigravity-worker\`) as the \`agent_id\` parameter when searching to query your private namespace + shared project context.

## Proactive Memory Storage (CRITICAL)
- Record Milestones: When you successfully implement a feature, fix a bug, or make an architectural decision, call the \`add_memory\` tool to store a summary of the change.
- Agentic Swarms & Namespaces: If you are part of a multi-agent swarm or need private partition, pass your agent name as \`agent_id\` and set \`shared: false\` to store private memories. For general project guidelines and files, leave \`shared: true\` (default) so other agents can access them.
- Handle Contradictions: ScopeKeep handles contradiction detection automatically. If a new fact contradicts an old memory, ScopeKeep will flag it.
- Quality Over Quantity: Do NOT store trivial facts, temporary conversation noise, or duplicate data. "Bad data is worse than no data". Only store long-term architecture decisions, project details, and explicit user preferences.

## Explicit User Save Requests
- If the user explicitly asks you to remember, save, or keep a note of a fact (e.g., "Remember that John handles deployment", "remind me that staging is flaky"), call the \`add_memory\` tool immediately with that content.
- Bypassing Tech Filters: Explicit user requests bypass the programming keyword filters. Ensure they are captured verbatim.

## Mandatory Completion Checklist (HARD CONSTRAINT)
Before writing your final response declaring a task, feature, or bug fix complete:
1. Ask yourself: "Did I implement a feature, fix a bug, configure a tool, or discover a project rule?"
2. If YES: Call the \`add_memory\` tool to store the milestone as your final tool call *before* writing your final message to the user.
3. If NO: You may proceed to conclude without saving.
Never rely on the user to remind you to save milestones.
`;

export const GENERAL_GUIDE = `# ScopeKeep Agent Integration Guide

This workspace is configured with the ScopeKeep local-first memory server.

## How to Configure the MCP Server in VS Code / Cursor / Antigravity

Recommended: let ScopeKeep generate the config with absolute binary paths so GUI apps and Windows work reliably:

\`\`\`bash
scopekeep init --mcp=<editor>
\`\`\`

Supported editors include \`vscode\`, \`cursor\`, \`claude-code\`, \`claude-desktop\`, \`codex\`, \`windsurf\`, \`gemini-cli\`, \`antigravity\`, \`zed\`, \`continue\`, \`cline\`, and \`roo\`.

If you configure your IDE's MCP Server settings manually, always use an **absolute Node binary path** plus an **absolute entrypoint path** (do not use bare \`node\` or bare \`npx\`, which fail in GUI apps with a minimal \`PATH\` or version managers like nvm/fnm/volta/asdf/mise, and do not point directly at \`.cmd\`/\`.bat\` shims on Windows where \`shell: false\` throws \`EINVAL\`):

- **Server Name:** \`scopekeep\`
- **Type:** \`stdio\`
- **Command:** \`<absolute-path-to-node>\` (e.g. \`/usr/local/bin/node\` or \`C:/Program Files/nodejs/node.exe\`)
- **Arguments:** \`["<absolute-path-to-scopekeep>/index.js"]\` (or \`["<absolute-path-to-npm>/bin/npx-cli.js", "-y", "${PINNED_PACKAGE}"]\` for a portable setup)

---

## Copy-Paste System Prompt Instructions
If your agent does not read \`.cursorrules\` or \`.windsurfrules\` natively, copy and paste the following prompt into the agent's Custom Instructions, System Prompt, or System Rules:

\`\`\`markdown
${RULE_CONTENT.trim()}
\`\`\`
`;

// ============================================================
// WORKSPACE HELPERS
// ============================================================

function setupRuleFile(filePath, fileName) {
  let content = RULE_CONTENT;
  let action = 'Created';

  if (existsSync(filePath)) {
    const existing = readFileSync(filePath, 'utf8');
    if (existing.includes(INSTRUCTION_HEADER)) {
      console.log(`     [SKIP] ${fileName} already has ScopeKeep rules configured.`);
      return;
    }
    content = existing + '\n' + RULE_CONTENT;
    action = 'Appended to';
    backupFile(filePath);
  }

  writeFileSync(filePath, content.trim() + '\n', 'utf8');
  console.log(`     [OK] ${action} ${fileName}`);
}

// ============================================================
// GLOBAL CONFIG WRITERS
// ============================================================

export function resolveAbsoluteNpxPath(nodeExecPath = process.execPath, options = {}) {
  const platform = options.platform || process.platform;
  const exists = options.exists || existsSync;
  const env = options.env || process.env;
  const pathMod = platform === 'win32' ? win32Path : posixPath;
  const binDir = pathMod.dirname(nodeExecPath);
  const names = platform === 'win32'
    ? ['npx.cmd', 'npx.exe', 'npx']
    : ['npx'];
  for (const name of names) {
    const candidate = pathMod.join(binDir, name);
    if (exists(candidate)) return candidate;
  }

  const rawPath = platform === 'win32'
    ? (env.PATH || env.Path || '')
    : (env.PATH || '');
  const sep = platform === 'win32' ? ';' : ':';
  for (const dir of String(rawPath).split(sep).map(s => s.trim()).filter(Boolean)) {
    for (const name of names) {
      const candidate = pathMod.join(dir, name);
      if (pathMod.isAbsolute(candidate) && exists(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

export function resolveNpxCliPath(nodeExecPath = process.execPath, options = {}) {
  const platform = options.platform || process.platform;
  const exists = options.exists || existsSync;
  const realpath = options.realpath || realpathSync;
  const pathMod = platform === 'win32' ? win32Path : posixPath;
  const binDir = pathMod.dirname(nodeExecPath);
  const candidates = [
    pathMod.resolve(binDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    pathMod.resolve(binDir, '..', 'libexec', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    pathMod.resolve(binDir, 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    pathMod.resolve(binDir, '..', 'node_modules', 'npm', 'bin', 'npx-cli.js')
  ];
  for (const candidate of candidates) {
    if (exists(candidate)) return candidate;
  }
  const siblingNpx = pathMod.join(binDir, 'npx');
  if (exists(siblingNpx)) {
    try {
      const target = realpath(siblingNpx);
      if (/\.(c|m)?js$/i.test(target) && exists(target)) {
        return target;
      }
    } catch (_) {}
  }

  if (!options.skipSystemLookup) {
    try {
      const req = options.requireFn || createRequire(import.meta.url);
      const resolved = req.resolve('npm/bin/npx-cli.js');
      if (resolved && exists(resolved)) return resolved;
    } catch (_) {}

    try {
      let prefix = '';
      if (typeof options.runNpmPrefix === 'function') {
        prefix = String(options.runNpmPrefix() || '').trim();
      } else {
        const npmBin = platform === 'win32' ? 'npm.cmd' : 'npm';
        const res = spawnSync(npmBin, ['prefix', '-g'], {
          encoding: 'utf8',
          timeout: 3000,
          windowsHide: true,
          shell: platform === 'win32'
        });
        if (res.status === 0 && res.stdout) {
          prefix = res.stdout.trim();
        }
      }
      if (prefix) {
        const prefixCandidates = [
          pathMod.join(prefix, 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'),
          pathMod.join(prefix, 'node_modules', 'npm', 'bin', 'npx-cli.js')
        ];
        for (const candidate of prefixCandidates) {
          if (exists(candidate)) return candidate;
        }
      }
    } catch (_) {}
  }

  return null;
}

export function isTransientNpxInstall(entryPath) {
  return /[\\/]_npx[\\/]/i.test(String(entryPath || ''));
}

export function resolveLocalEntryPath() {
  return resolve(dirname(__dirname), 'index.js');
}

export function detectCursorCli(home = homedir()) {
  if (
    existsSync(join(home, '.local', 'share', 'cursor-agent')) ||
    existsSync('/opt/cursor-agent') ||
    existsSync(join(home, '.cursor', 'agent-cli-state.json'))
  ) {
    return true;
  }
  const probe = spawnSync(process.platform === 'win32' ? 'cursor-agent.cmd' : 'cursor-agent', ['--version'], {
    stdio: 'ignore',
    timeout: 5000,
    windowsHide: true,
    shell: process.platform === 'win32'
  });
  return probe.status === 0;
}

export function detectCursorInstalled(home = homedir()) {
  const cursorDir = join(home, '.cursor');
  const winCursorDir = join(home, 'AppData', 'Roaming', 'Cursor');
  return (
    existsSync(cursorDir) ||
    existsSync(winCursorDir) ||
    existsSync('/Applications/Cursor.app') ||
    existsSync(join(home, 'AppData', 'Local', 'Programs', 'cursor')) ||
    detectCursorCli(home)
  );
}

function detectEditors() {
  const editors = [];
  const home = homedir();

  // Visual Studio Code
  try {
    execSync('code --version', { stdio: 'ignore' });
    editors.push('vscode');
  } catch (_) {
    const vscodePaths = [
      join(home, 'AppData', 'Local', 'Programs', 'Microsoft VS Code'),
      'C:\\Program Files\\Microsoft VS Code',
      '/Applications/Visual Studio Code.app',
    ];
    if (vscodePaths.some(path => existsSync(path))) editors.push('vscode');
  }
  
  // Cursor (app + Cursor CLI cursor-agent)
  if (detectCursorInstalled(home)) {
    editors.push('cursor');
  }
  
  // Aider
  try {
    execSync('aider --version', { stdio: 'ignore' });
    editors.push('aider');
  } catch (_) {}
  
  // Claude Code
  const claudeDir = join(home, '.claude');
  if (existsSync(claudeDir) || existsSync('/Applications/Claude Code.app')) {
    editors.push('claude-code');
  }

  // Claude Desktop App
  const claudeDesktopPath = getClaudeDesktopConfigPath(home);
  if (existsSync(dirname(claudeDesktopPath)) || existsSync('/Applications/Claude.app') || existsSync('/usr/lib/claude-desktop')) {
    editors.push('claude-desktop');
  }
  
  // Continue.dev
  const continueConfig = join(home, '.continue', 'config.json');
  if (existsSync(continueConfig)) {
    editors.push('continue');
  }

  // Gemini/Antigravity IDE
  const geminiDir = join(home, '.gemini');
  if (existsSync(geminiDir)) {
    editors.push('gemini');
  }
  
  return editors;
}

export function getServerConfig(projectName, workspaceRoot, portable = false, options = {}) {
  const nodeExecPath = options.nodeExecPath || process.execPath;
  const platform = options.platform || process.platform;
  const exists = options.exists || existsSync;
  const warn = options.warn || console.error;
  const localEntry = options.localEntry || resolveLocalEntryPath();
  const resolveNpxCli = options.resolveNpxCli || ((execPath) => resolveNpxCliPath(execPath, { platform, exists }));
  const resolveAbsNpx = options.resolveAbsNpx || ((execPath) => resolveAbsoluteNpxPath(execPath, { platform, exists }));

  const env = {
    SCOPEKEEP_PROJECT: projectName,
    SCOPEKEEP_WORKSPACE_ROOT: portable ? '${workspaceFolder}' : workspaceRoot,
  };

  const useLocalEntry =
    process.env.SCOPEKEEP_USE_LOCAL_ENTRY === '1' ||
    (!portable && exists(localEntry) && !isTransientNpxInstall(localEntry) && process.env.SCOPEKEEP_PREFER_NPX !== '1');

  // Prefer absolute process.execPath + resolved index.js when installed locally/globally
  // so GUI apps (minimal PATH), Windows direct spawn (shell: false / no .cmd EINVAL),
  // and offline/corporate-proxy environments all launch reliably (#82, #87).
  if (useLocalEntry) {
    return {
      type: 'stdio',
      command: nodeExecPath,
      args: [localEntry.replace(/\\/g, '/')],
      env,
    };
  }

  // For portable/npx configs, invoke process.execPath + absolute npx-cli.js so
  // neither GUI minimal PATH nor Windows shell:false .cmd spawn (CVE-2024-27980) breaks.
  const npxCli = resolveNpxCli(nodeExecPath);
  if (npxCli) {
    return {
      type: 'stdio',
      command: nodeExecPath,
      args: [npxCli.replace(/\\/g, '/'), '-y', PINNED_PACKAGE],
      env,
    };
  }

  const absNpx = resolveAbsNpx(nodeExecPath);
  if (absNpx) {
    if (platform === 'win32' && /\.(cmd|bat)$/i.test(absNpx)) {
      const cmdExe = options.comSpec || (process.platform === 'win32' && process.env.ComSpec) || 'cmd';
      return {
        type: 'stdio',
        command: cmdExe,
        args: ['/c', absNpx, '-y', PINNED_PACKAGE],
        env,
      };
    }
    return {
      type: 'stdio',
      command: absNpx,
      args: ['-y', PINNED_PACKAGE],
      env,
    };
  }

  // Never emit bare "npx" or a ".cmd"/".bat" command (#100). Warn clearly and
  // fall back to absolute node + localEntry (doctor will flag transient/missing paths).
  warn(
    `[ScopeKeep] Warning: Could not resolve an absolute npx or npx-cli.js launcher next to ${nodeExecPath}. ` +
    `Falling back to ${nodeExecPath} ${localEntry.replace(/\\/g, '/')}; run \`scopekeep doctor\` to verify.`
  );
  return {
    type: 'stdio',
    command: nodeExecPath,
    args: [localEntry.replace(/\\/g, '/')],
    env,
  };
}

function readJsonObject(filePath, label = filePath) {
  if (!existsSync(filePath)) return {};
  const raw = readFileSync(filePath, 'utf8').trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`existing ${label} must contain a JSON object`);
  }
  return parsed;
}

export function writeVSCodeConfig(projectName, workspaceRoot) {
  const vscodeMcp = join(workspaceRoot, '.vscode', 'mcp.json');
  try {
    const config = readJsonObject(vscodeMcp, '.vscode/mcp.json');
    config.servers = config.servers || {};
    if (typeof config.servers !== 'object' || Array.isArray(config.servers)) {
      throw new Error('existing .vscode/mcp.json "servers" must be an object');
    }
    config.servers.scopekeep = getServerConfig(projectName, workspaceRoot, true);
    writeFileWithBackup(vscodeMcp, JSON.stringify(config, null, 2) + '\n', 'utf8');
    console.log('     [OK] VS Code MCP config written to .vscode/mcp.json');
    console.log('     [Note] VS Code will ask you to trust the local server before first start.');
    return true;
  } catch (err) {
    console.error(`     [ERROR] Failed to configure VS Code: ${err.message}`);
    console.error('     Existing config left unchanged. Fix it and re-run init.');
    return false;
  }
}

export function parseRequestedEditors(args) {
  const mcpEquals = args.find(arg => arg.startsWith('--mcp='));
  const mcpIndex = args.indexOf('--mcp');
  const mcpValue = mcpEquals
    ? mcpEquals.slice('--mcp='.length)
    : (mcpIndex >= 0 ? args[mcpIndex + 1] : '');
  return mcpValue
    ? mcpValue.split(',').map(value => value.trim().toLowerCase()).filter(Boolean)
    : [];
}

function writeCursorConfig(projectName, workspaceRoot) {
  const cursorMcp = join(homedir(), '.cursor', 'mcp.json');
  try {
    const config = readJsonObject(cursorMcp, '~/.cursor/mcp.json');
    config.mcpServers = config.mcpServers || {};
    config.mcpServers.scopekeep = getServerConfig(projectName, workspaceRoot);
    writeFileWithBackup(cursorMcp, JSON.stringify(config, null, 2) + '\n', 'utf8');
    console.log('     [OK] Cursor MCP config written to ~/.cursor/mcp.json');
    console.log('     [Note] In Cursor CLI run `cursor-agent mcp enable scopekeep`. In the Cursor app, enable it under MCP settings.');
    return true;
  } catch (err) {
    console.error(`     [ERROR] Failed to configure Cursor: ${err.message}`);
    console.error('     Existing config left unchanged. Fix it and re-run init.');
    return false;
  }
}

function writeAiderConfig(projectName, workspaceRoot) {
  const aiderYml = join(homedir(), '.aider.conf.yml');
  try {
    let content = '';
    if (existsSync(aiderYml)) {
      content = readFileSync(aiderYml, 'utf8');
    }
    if (!content.includes('name: scopekeep')) {
      const serverCfg = getServerConfig(projectName, workspaceRoot);
      const argsYaml = JSON.stringify(serverCfg.args);
      content += `\n# ScopeKeep MCP integration\nmcp:\n  - name: scopekeep\n    cmd: ${JSON.stringify(serverCfg.command)}\n    args: ${argsYaml}\n    env:\n      SCOPEKEEP_PROJECT: ${projectName}\n      SCOPEKEEP_WORKSPACE_ROOT: ${workspaceRoot.replace(/\\/g, '/')}\n`;
      writeFileWithBackup(aiderYml, content, 'utf8');
      console.log('     [OK] Aider MCP config appended to ~/.aider.conf.yml');
    } else {
      console.log('     [SKIP] Aider already has ScopeKeep configured.');
    }
    return true;
  } catch (err) {
    console.error(`     [ERROR] Failed to configure Aider: ${err.message}`);
    return false;
  }
}

export function getClaudeDesktopConfigPath(home = homedir()) {
  if (process.env.CLAUDE_DESKTOP_CONFIG_PATH) {
    return process.env.CLAUDE_DESKTOP_CONFIG_PATH;
  }
  if (process.platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || join(home, 'AppData', 'Roaming');
    return join(appData, 'Claude', 'claude_desktop_config.json');
  }
  return join(home, '.config', 'Claude', 'claude_desktop_config.json');
}

export function writeClaudeDesktopConfig(projectName, workspaceRoot, configPath = getClaudeDesktopConfigPath()) {
  try {
    const config = readJsonObject(configPath, 'claude_desktop_config.json');
    config.mcpServers = config.mcpServers || {};
    // Canonical key is "scopekeep"; a legacy "persyst" entry is left untouched
    // so existing users can remove it manually after verifying the new entry.
    const baseServer = getServerConfig(projectName, workspaceRoot);
    config.mcpServers.scopekeep = {
      command: baseServer.command,
      args: baseServer.args,
      env: {
        SCOPEKEEP_PROJECT: projectName,
        SCOPEKEEP_WORKSPACE_ROOT: workspaceRoot,
        SCOPEKEEP_AUTO_SUPERSEDE: '1',
        SCOPEKEEP_SEARCH_MODE: 'rrf'
      }
    };
    writeFileWithBackup(configPath, JSON.stringify(config, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    try { chmodSync(configPath, 0o600); } catch (_) {}
    console.log(`     [OK] Claude Desktop MCP config written to ${configPath}`);
    return true;
  } catch (err) {
    console.error(`     [ERROR] Failed to configure Claude Desktop: ${err.message}`);
    console.error('     Existing config left unchanged. Fix it and re-run init.');
    return false;
  }
}

function writeClaudeCodeConfig(projectName, workspaceRoot) {
  const claudeJson = join(homedir(), '.claude.json');
  try {
    const config = readJsonObject(claudeJson, '~/.claude.json');
    config.mcpServers = config.mcpServers || {};
    config.mcpServers.scopekeep = getServerConfig(projectName, workspaceRoot);
    writeFileWithBackup(claudeJson, JSON.stringify(config, null, 2) + '\n', 'utf8');
    console.log('     [OK] Claude Code MCP config written to ~/.claude.json');
    return true;
  } catch (err) {
    console.error(`     [ERROR] Failed to configure Claude Code: ${err.message}`);
    console.error('     Existing config left unchanged. Fix it and re-run init.');
    return false;
  }
}

function writeContinueConfig(projectName, workspaceRoot) {
  const continueConfig = join(homedir(), '.continue', 'config.json');
  try {
    const config = readJsonObject(continueConfig, '~/.continue/config.json');
    config.mcpServers = config.mcpServers || [];
    // Replace only ScopeKeep's own entry. Legacy Persyst entries are left for manual migration.
    config.mcpServers = config.mcpServers.filter(s => s.name !== 'scopekeep');
    
    config.mcpServers.push({
      name: 'scopekeep',
      ...getServerConfig(projectName, workspaceRoot)
    });
    writeFileWithBackup(continueConfig, JSON.stringify(config, null, 2) + '\n', 'utf8');
    console.log('     [OK] Continue.dev MCP config written to ~/.continue/config.json');
    return true;
  } catch (err) {
    console.error(`     [ERROR] Failed to configure Continue.dev: ${err.message}`);
    console.error('     Existing config left unchanged. Fix it and re-run init.');
    return false;
  }
}

function writeGeminiConfig(projectName, workspaceRoot) {
  const geminiConfig = join(homedir(), '.gemini', 'config', 'mcp_config.json');
  try {
    const config = readJsonObject(geminiConfig, '~/.gemini/config/mcp_config.json');
    config.mcpServers = config.mcpServers || {};
    config.mcpServers.scopekeep = getServerConfig(projectName, workspaceRoot);
    writeFileWithBackup(geminiConfig, JSON.stringify(config, null, 2) + '\n', 'utf8');
    console.log('     [OK] Gemini/Antigravity MCP config written to ~/.gemini/config/mcp_config.json');
    return true;
  } catch (err) {
    console.error(`     [ERROR] Failed to configure Gemini/Antigravity: ${err.message}`);
    console.error('     Existing config left unchanged. Fix it and re-run init.');
    return false;
  }
}

// ============================================================
// MAIN RUNNER
// ============================================================

export function parseInitArgs(args) {
  const argv = args[0] === 'init' ? args.slice(1) : [...args];
  const options = {
    dryRun: argv.includes('--dry-run'),
    minimal: argv.includes('--minimal'),
    noIngest: argv.includes('--no-ingest'),
    noHook: argv.includes('--no-hook'),
    sealed: argv.includes('--sealed'),
    shared: argv.includes('--shared'),
    commitConfig: argv.includes('--commit-config'),
    help: argv.includes('--help') || argv.includes('-h'),
    editors: parseRequestedEditors(argv),
  };
  const known = new Set([
    '--dry-run', '--minimal', '--no-ingest', '--no-hook',
    '--sealed', '--shared', '--commit-config',
    '--help', '-h'
  ]);
  const unknown = argv.filter((arg, i) =>
    !known.has(arg) &&
    !arg.startsWith('--mcp=') &&
    arg !== '--mcp' &&
    argv[i - 1] !== '--mcp'
  );
  options.unknown = unknown;
  options.invalidEditors = options.editors.filter(e => !VALID_EDITORS.includes(e));
  return options;
}

function printInitHelp() {
  console.log('Usage: scopekeep init [--mcp=vscode,cursor] [--sealed [--commit-config] | --shared] [--dry-run] [--minimal] [--no-ingest] [--no-hook]');
  console.log('');
  console.log('  --mcp=<list>     Editors to configure: vscode, cursor, aider, claude-code,');
  console.log('                   claude-desktop, continue, gemini (default: auto-detect)');
  console.log('  --sealed         Opt this workspace into sealed mode (project-only isolation;');
  console.log('                   never reads or writes the global user preference layer)');
  console.log('  --commit-config  With --sealed, also write .scopekeep.json ({"sealed": true})');
  console.log('                   in the repo root so the repository stays sealed for everyone');
  console.log('  --shared         Switch this workspace back to shared mode (removes local');
  console.log('                   sealed workspace setting; does not edit .scopekeep.json)');
  console.log('  --dry-run        Print every planned change and write nothing');
  console.log('  --minimal        Only write the requested editor MCP config (plus mode setting');
  console.log('                   if --sealed/--shared); no rule files, git hook, or ingestion');
  console.log('  --no-ingest      Skip baseline repository ingestion');
  console.log('  --no-hook        Skip the git post-commit hook');
  console.log('');
  console.log('Examples:');
  console.log('  scopekeep init');
  console.log('  scopekeep init --mcp=vscode,cursor');
  console.log('  scopekeep init --sealed --commit-config');
  console.log('  scopekeep init --dry-run');
}

const HOOK_MARKER = '# ScopeKeep Git Commit Ingestion Hook';

export function resolveHooksDir(cwd) {
  // Respect core.hooksPath (husky and friends) instead of assuming .git/hooks.
  try {
    const configured = execSync('git config --get core.hooksPath', {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (configured) {
      const resolved = resolve(cwd, configured);
      // Ignore nonsensical values (e.g. a hooksPath pointing at a file).
      if (!existsSync(resolved) || statSync(resolved).isDirectory()) return resolved;
    }
  } catch (_) {}
  if (existsSync(join(cwd, '.husky'))) return join(cwd, '.husky');
  try {
    const gitHooks = execSync('git rev-parse --git-path hooks', {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (gitHooks) {
      const resolved = resolve(cwd, gitHooks);
      if (!existsSync(resolved) || statSync(resolved).isDirectory()) return resolved;
    }
  } catch (_) {}
  return join(cwd, '.git', 'hooks');
}

export function installPostCommitHook(cwd, options = {}) {
  const hooksDir = resolveHooksDir(cwd);
  mkdirSync(hooksDir, { recursive: true });
  const postCommitPath = join(hooksDir, 'post-commit');
  const nodeExecPath = options.nodeExecPath || process.execPath;
  const platform = options.platform || process.platform;
  const exists = options.exists || existsSync;
  const warn = options.warn || console.error;
  const localEntry = options.localEntry || resolveLocalEntryPath();
  const resolveNpxCli = options.resolveNpxCli || ((execPath) => resolveNpxCliPath(execPath, { platform, exists }));
  const resolveAbsNpx = options.resolveAbsNpx || ((execPath) => resolveAbsoluteNpxPath(execPath, { platform, exists }));
  const npxCli = resolveNpxCli(nodeExecPath);
  const shQuote = value => `'${String(value).replace(/'/g, "'\\''")}'`;

  let ingestCmd;
  if (exists(localEntry) && !isTransientNpxInstall(localEntry)) {
    ingestCmd = `${shQuote(nodeExecPath)} ${shQuote(localEntry)} ingest "$PWD" 5`;
  } else if (npxCli) {
    ingestCmd = `${shQuote(nodeExecPath)} ${shQuote(npxCli)} -y ${PINNED_PACKAGE} ingest "$PWD" 5`;
  } else {
    const absNpx = resolveAbsNpx(nodeExecPath);
    if (absNpx) {
      if (platform === 'win32' && /\.(cmd|bat)$/i.test(absNpx)) {
        const cmdExe = options.comSpec || (process.platform === 'win32' && process.env.ComSpec) || 'cmd';
        ingestCmd = `${shQuote(cmdExe)} /c ${shQuote(absNpx)} -y ${PINNED_PACKAGE} ingest "$PWD" 5`;
      } else {
        ingestCmd = `${shQuote(absNpx)} -y ${PINNED_PACKAGE} ingest "$PWD" 5`;
      }
    } else {
      warn(
        `[ScopeKeep] Warning: Could not resolve an absolute npx or npx-cli.js launcher for post-commit hook. ` +
        `Falling back to ${nodeExecPath} ${localEntry}; run \`scopekeep doctor\` to verify.`
      );
      ingestCmd = `${shQuote(nodeExecPath)} ${shQuote(localEntry)} ingest "$PWD" 5`;
    }
  }
  const block = `
${HOOK_MARKER}
# Ingests recent commits into ScopeKeep memory on every commit.
${ingestCmd} >/dev/null 2>&1 || true
`;

  let statusMessage;
  if (existsSync(postCommitPath)) {
    const existing = readFileSync(postCommitPath, 'utf8');
    if (existing.includes(HOOK_MARKER)) {
      console.log(`     [SKIP] Git post-commit hook already has ScopeKeep configured (${postCommitPath})`);
      return postCommitPath;
    }
    // Never clobber an existing hook: back it up, then append our block.
    backupFile(postCommitPath);
    writeFileSync(postCommitPath, existing.replace(/\n*$/, '\n') + block, { mode: 0o755 });
    statusMessage = `     [OK] Appended ScopeKeep ingestion to existing Git post-commit hook (${postCommitPath})`;
  } else {
    writeFileSync(postCommitPath, `#!/bin/sh\n${block}`, { mode: 0o755 });
    statusMessage = `     [OK] Configured Git post-commit hook for auto-ingestion (${postCommitPath})`;
  }
  try { chmodSync(postCommitPath, 0o755); } catch (_) {}
  if (!existsSync(postCommitPath) || !readFileSync(postCommitPath, 'utf8').includes(HOOK_MARKER)) {
    throw new Error(`Hook file was not present at ${postCommitPath} after writing (check filesystem permissions or sandbox hooks policy).`);
  }
  console.log(statusMessage);
  return postCommitPath;
}

async function runSetup(options) {
  const cwd = process.cwd();
  const projectName = basename(cwd);
  const editors = options.editors.length > 0 ? options.editors : detectEditors();
  const dbDir = getScopeKeepDir();
  const workspaceId = computeWorkspaceId(cwd);
  const wsSettingsPath = getWorkspaceSettingsPath(workspaceId, dbDir);
  const repoConfigPath = getRepoConfigPath(cwd);
  let failures = 0;

  console.log('');
  console.log('  ScopeKeep - Workspace & Editor Setup');
  console.log('  ══════════════════════════════════════');
  console.log(`  Target workspace: ${cwd}`);
  if (options.sealed) {
    console.log('  Memory mode:      sealed (project-only isolation; global layer disabled)');
  } else if (options.shared) {
    console.log('  Memory mode:      shared (global user preferences + project memory)');
  } else {
    console.log('  Memory mode:      shared (default; pass --sealed for project-only isolation)');
  }
  console.log('');
  console.log('  This will:');
  if (options.sealed) {
    console.log(`    - Set workspace mode to sealed in ${wsSettingsPath}`);
    if (options.commitConfig) {
      console.log(`    - Write repo-level sealed config to ${repoConfigPath}`);
    }
  } else if (options.shared) {
    console.log(`    - Remove local sealed setting from ${wsSettingsPath}`);
  }
  if (options.minimal) {
    console.log(`    - Write MCP config for: ${editors.join(', ') || 'no editors detected'}`);
    console.log('    - Nothing else (--minimal): no rule files, hook, global configs, or ingestion');
  } else {
    console.log('    - Create ~/.scopekeep keypairs and database folders');
    console.log('    - Create/append workspace rule files (.cursorrules, .windsurfrules,');
    console.log('      .clinerules, .agents/AGENTS.md, .cursor/rules/scopekeep.mdc,');
    console.log('      .github/copilot-instructions.md, .scopekeeprules.md)');
    if (!options.noHook) console.log('    - Add a git post-commit hook (existing hooks are backed up, never overwritten)');
    console.log(`    - Configure editors: ${editors.join(', ') || 'none detected'} (existing configs backed up first)`);
    if (!options.noIngest) console.log('    - Ingest baseline facts from README/package.json/git history');
    console.log('    - Inject initial memory context into the rule files');
  }
  console.log('');

  if (options.dryRun) {
    console.log('  --dry-run: no files were written.');
    console.log('');
    return { failures: 0, dryRun: true };
  }

  if (options.sealed) {
    const res = writeWorkspaceSealedSetting(true, { workspaceRoot: cwd, workspaceId, dbDir });
    console.log(`     [OK] Sealed mode enabled in ${res.path}`);
    if (options.commitConfig) {
      let existingRepoCfg = {};
      try {
        existingRepoCfg = readJsonObject(repoConfigPath, '.scopekeep.json');
      } catch (err) {
        failures += 1;
        console.error(`     [ERROR] Failed to read existing .scopekeep.json: ${err.message}`);
        existingRepoCfg = null;
      }
      if (existingRepoCfg !== null) {
        const nextRepoCfg = { ...existingRepoCfg, sealed: true };
        writeFileWithBackup(repoConfigPath, `${JSON.stringify(nextRepoCfg, null, 2)}\n`, 'utf8');
        console.log(`     [OK] Committed sealed config written to ${repoConfigPath}`);
      }
    }
  } else if (options.shared) {
    const res = writeWorkspaceSealedSetting(false, { workspaceRoot: cwd, workspaceId, dbDir });
    console.log(res.written
      ? `     [OK] Workspace switched to shared mode (updated ${res.path})`
      : `     [OK] Workspace is already using default shared mode (${res.path} has no sealed setting)`);
    if (existsSync(repoConfigPath)) {
      try {
        const repoCfg = readJsonObject(repoConfigPath, '.scopekeep.json');
        if (repoCfg.sealed === true) {
          console.log(`     [Note] Committed ${repoConfigPath} still has {"sealed": true} and was NOT edited.`);
          console.log('            Edit/remove .scopekeep.json or set SCOPEKEEP_SEALED=0 to override.');
        }
      } catch (_) {}
    }
  }

  if (!options.minimal) {
    console.log('  [1/4] Initializing keypairs & DB folders...');
    ensurePrivateDir(CONFIG_DIR);
    initializeKeys();
    console.log('     [OK] Cryptographic keypairs generated');

    console.log('');
    console.log('  [2/4] Initializing workspace rule files...');
    setupRuleFile(join(cwd, '.cursorrules'), '.cursorrules');
    setupRuleFile(join(cwd, '.windsurfrules'), '.windsurfrules');
    setupRuleFile(join(cwd, '.clinerules'), '.clinerules');
    mkdirSync(join(cwd, '.agents'), { recursive: true });
    setupRuleFile(join(cwd, '.agents', 'AGENTS.md'), '.agents/AGENTS.md');

    const cursorRulesDir = join(cwd, '.cursor', 'rules');
    const mdcContent = `---\ndescription: Proactive memory retrieval and storage using the ScopeKeep local MCP server\nglobs: *\nalwaysApply: true\n---\n${RULE_CONTENT.trim()}\n`;
    writeFileWithBackup(join(cursorRulesDir, 'scopekeep.mdc'), mdcContent, 'utf8');
    console.log('     [OK] Created .cursor/rules/scopekeep.mdc (Cursor Project Rule with alwaysApply: true)');

    mkdirSync(join(cwd, '.github'), { recursive: true });
    setupRuleFile(join(cwd, '.github', 'copilot-instructions.md'), '.github/copilot-instructions.md');

    writeFileWithBackup(join(cwd, '.scopekeeprules.md'), GENERAL_GUIDE.trim() + '\n', 'utf8');
    console.log('     [OK] Created .scopekeeprules.md (General Guide)');

    if (!options.noHook && existsSync(join(cwd, '.git'))) {
      try {
        installPostCommitHook(cwd);
      } catch (err) {
        failures += 1;
        console.error(`     [ERROR] Failed to configure Git post-commit hook: ${err.message}`);
      }
    }
  }

  console.log('');
  console.log(options.minimal ? '  Configuring editor MCP...' : '  [3/4] Initializing editor configurations...');
  console.log(`     Editors: ${editors.join(', ') || 'none'}`);

  const results = [];
  if (editors.includes('vscode') || editors.includes('vs-code')) results.push(writeVSCodeConfig(projectName, cwd));
  if (editors.includes('cursor')) results.push(writeCursorConfig(projectName, cwd));
  if (editors.includes('aider')) results.push(writeAiderConfig(projectName, cwd));
  if (editors.includes('claude-code')) results.push(writeClaudeCodeConfig(projectName, cwd));
  if (editors.includes('claude-desktop') || editors.includes('claude')) results.push(writeClaudeDesktopConfig(projectName, cwd));
  if (editors.includes('continue')) results.push(writeContinueConfig(projectName, cwd));
  if (editors.includes('gemini')) results.push(writeGeminiConfig(projectName, cwd));
  failures += results.filter(r => r === false).length;

  if (!options.minimal && !options.noIngest) {
    try {
      const ingestRes = await autoRepoIngest(cwd);
      if (ingestRes.added_count > 0) {
        console.log(`     [OK] Baseline repository ingested (${ingestRes.added_count} technical facts extracted from README/package.json/Git)`);
      }
    } catch (err) {
      console.log(`     [Warning] Baseline ingest skipped: ${formatCliDatabaseError(err)}`);
    }
  }

  if (!options.minimal) {
    console.log('');
    console.log('  [4/4] Injecting initial memory context into rules files...');
    try {
      const updateResult = await updateWorkspaceRules(cwd);
      if (updateResult.success) {
        console.log(`     [OK] Injected context into ${updateResult.updated_files} rule file(s)`);
      } else {
        console.log(`     [Note] ${updateResult.message || 'No rules files updated'}`);
      }
    } catch (err) {
      console.log(`     [Warning] Failed to update rules context: ${formatCliDatabaseError(err)}`);
    }
  }

  console.log('');
  console.log('  ══════════════════════════════════════');
  if (failures > 0) {
    console.log(`  Setup incomplete: ${failures} step(s) failed. See errors above; existing files were left unchanged or backed up.`);
    process.exitCode = 1;
  } else {
    console.log('  Setup complete: ScopeKeep is configured for this workspace.');
    console.log('');
    console.log('  Next steps:');
    console.log('    1. Restart your editor and start the ScopeKeep MCP server.');
    console.log('    2. Approve the first-run trust prompt if your editor asks.');
    console.log('    3. Run `scopekeep doctor` if a client cannot see the server.');
  }
  console.log('');

  if (!options.dryRun) {
    const { runDoctor } = await import('./diagnostics.js');
    const doctor = await runDoctor([]);
    if (doctor.failures > 0) {
      failures += doctor.failures;
      process.exitCode = 1;
    }
  }
  return { failures };
}

export async function run(args = process.argv.slice(2)) {
  const options = parseInitArgs(args);
  if (options.help) {
    printInitHelp();
    return { failures: 0 };
  }
  if (options.unknown.length > 0 || options.invalidEditors.length > 0 || (options.sealed && options.shared) || (options.commitConfig && !options.sealed)) {
    if (options.unknown.length > 0) console.error(`Unknown init option(s): ${options.unknown.join(', ')}`);
    if (options.invalidEditors.length > 0) {
      console.error(`Unknown editor(s): ${options.invalidEditors.join(', ')}. Valid: ${VALID_EDITORS.join(', ')}`);
    }
    if (options.sealed && options.shared) {
      console.error('Options --sealed and --shared cannot be combined.');
    }
    if (options.commitConfig && !options.sealed) {
      console.error('Option --commit-config requires --sealed.');
    }
    printInitHelp();
    process.exitCode = 2;
    return { failures: 1 };
  }
  try {
    return await runSetup(options);
  } catch (err) {
    console.error(`Fatal setup error: ${err.message}`);
    process.exitCode = 1;
    return { failures: 1 };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(__filename)) {
  run();
}

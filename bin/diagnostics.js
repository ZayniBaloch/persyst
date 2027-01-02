#!/usr/bin/env node

import { accessSync, constants, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { dirname, isAbsolute, join, resolve } from 'path';
import { spawn, spawnSync } from 'child_process';
import db, {
  ACTIVE_DATABASE_PATH,
  ACTIVE_SQLITE_DRIVER,
  DATABASE_ENCRYPTION_STATUS,
  VECTOR_BACKEND,
  WORKSPACE_ID,
  WORKSPACE_ROOT,
  closeDatabase,
  isDatabaseOpen
} from '../src/database.js';
import { computeWorkspaceSavings } from '../src/metrics.js';
import { getGlobalStatusSummary, resolveWorkspaceMode } from '../src/scopes.js';
import { isEnvEnabled } from '../src/env.js';
import { getScopeKeepDir } from '../src/paths.js';
import { isScopeKeepHookCommand, matcherAllowsCompact } from './setup.js';
import {
  detectCursorInstalled,
  getAntigravityConfigPath,
  getAntigravityWorkspaceConfigPath,
  getClaudeDesktopConfigPath,
  getClineConfigPaths,
  getCodexConfigPath,
  getContinueLegacyConfigPath,
  getContinueYamlPath,
  getGeminiCliConfigPath,
  getOpenCodeConfigPath,
  getRooConfigPaths,
  getWindsurfConfigPath,
  getZedConfigPath,
  parseCodexServerSection,
  parseJsonc,
  resolveClineConfigPath,
  resolveHooksDir,
  resolveRooConfigPath,
  validateToml,
  validateYaml
} from './init.js';
import { createRequire } from 'module';
import {
  formatCliDatabaseError,
  probeNativeSqliteAddon,
  probeNodeSqlite,
  probeSqliteDriver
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

function parseEnginesNode(range = ROOT_PACKAGE.engines?.node || '>=20.19.0') {
  const match = String(range).match(/>=\s*(\d+)\.(\d+)\.(\d+)/);
  if (!match) return { major: 20, minor: 19, patch: 0, raw: range };
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), raw: range };
}

function nodeVersionSupported() {
  const required = parseEnginesNode();
  const [major, minor, patch] = process.versions.node.split('.').map(Number);
  if (major !== required.major) return major > required.major;
  if (minor !== required.minor) return minor > required.minor;
  return patch >= required.patch;
}

function commandVersion(command, args = ['--version']) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true,
    shell: process.platform === 'win32'
  });
  if (result.status !== 0) {
    return { ok: false, detail: (result.stderr || result.stdout || `${command} not found`).trim() };
  }
  return { ok: true, detail: String(result.stdout || result.stderr || '').trim().split(/\r?\n/)[0] };
}

function inspectJsonMcpConfig(configPath, containerKey, label, options = {}) {
  if (!existsSync(configPath)) {
    return { configured: false, valid: false, path: configPath, reason: 'not found' };
  }
  try {
    const raw = readFileSync(configPath, 'utf8');
    const config = options.jsonc ? parseJsonc(raw) : JSON.parse(raw);
    const server = config?.[containerKey]?.scopekeep;
    if (!server) return { configured: false, valid: false, path: configPath, reason: `${label} scopekeep server missing` };
    if (!server.command) {
      return { configured: true, valid: false, path: configPath, reason: `${label} scopekeep server is missing "command"` };
    }
    return {
      configured: true,
      valid: true,
      path: configPath,
      command: server.command,
      args: server.args || [],
      env: server.env || {}
    };
  } catch (error) {
    return {
      configured: true,
      valid: false,
      path: configPath,
      reason: `invalid ${options.jsonc ? 'JSONC' : 'JSON'}: ${error.message}`
    };
  }
}

function probeDataDirWritable(dirPath) {
  const probe = join(dirPath, `.scopekeep-write-probe-${process.pid}`);
  try {
    mkdirSync(dirPath, { recursive: true });
    writeFileSync(probe, 'ok\n', 'utf8');
    accessSync(probe, constants.R_OK | constants.W_OK);
    return { ok: true, detail: dirPath };
  } catch (err) {
    return { ok: false, detail: `${dirPath}: ${err.message}` };
  } finally {
    try { unlinkSync(probe); } catch (_) {}
  }
}

function probeOptionalSqliteVec() {
  try {
    createRequire(import.meta.url).resolve('sqlite-vec');
    return { ok: true, detail: 'sqlite-vec package resolved' };
  } catch (err) {
    return { ok: false, detail: `sqlite-vec unavailable (${err.message}); JS vector fallback will be used` };
  }
}

function resolvePostCommitHookPath(workspaceRoot) {
  return join(resolveHooksDir(workspaceRoot), 'post-commit');
}

export function inspectContinueConfig(configPath = join(homedir(), '.continue', 'config.json')) {
  if (!existsSync(configPath)) {
    return { configured: false, valid: false, path: configPath, reason: 'not found' };
  }
  try {
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    const servers = Array.isArray(config?.mcpServers) ? config.mcpServers : [];
    const server = servers.find(entry => entry?.name === 'scopekeep');
    if (!server) return { configured: false, valid: false, path: configPath, reason: 'scopekeep server missing' };
    return {
      configured: true,
      valid: true,
      path: configPath,
      command: server.command,
      args: server.args || [],
      env: server.env || {}
    };
  } catch (error) {
    return { configured: true, valid: false, path: configPath, reason: `invalid JSON: ${error.message}` };
  }
}

function parseYamlScalar(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (value.startsWith('"')) {
    try { return JSON.parse(value); } catch (_) {
      for (let i = 1; i < value.length; i++) {
        if (value[i] === '"' && value[i - 1] !== '\\') {
          try { return JSON.parse(value.slice(0, i + 1)); } catch (_) {}
          break;
        }
      }
    }
  }
  if (value.startsWith("'")) {
    const end = value.indexOf("'", 1);
    if (end > 0) return value.slice(1, end).replace(/''/g, "'");
  }
  return value.replace(/\s+#.*$/, '').trim();
}

function parseContinueYamlServer(content) {
  const lines = String(content).split(/\r?\n/);
  const start = lines.findIndex(line => /^\s*-\s+name:\s*["']?scopekeep["']?\s*(?:#.*)?$/.test(line));
  if (start === -1) return { found: false };

  const dashIndent = lines[start].match(/^\s*/)[0].length;
  const blockLines = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) { blockLines.push(line); continue; }
    const indent = line.match(/^\s*/)[0].length;
    if (indent <= dashIndent) break;
    blockLines.push(line);
  }

  const nonEmptyIndents = blockLines.filter(line => line.trim()).map(line => line.match(/^\s*/)[0].length);
  const base = nonEmptyIndents.length > 0 ? Math.min(...nonEmptyIndents) : dashIndent + 2;
  const fieldRe = name => new RegExp(`^\\s{${base},}${name}:\\s*(.*)$`);
  const fieldValue = name => {
    const re = fieldRe(name);
    for (const line of blockLines) {
      const match = re.exec(line);
      if (match) return match[1];
    }
    return undefined;
  };

  const commandRaw = fieldValue('command');
  const command = commandRaw !== undefined ? parseYamlScalar(commandRaw) : undefined;

  const args = [];
  const argsLineIndex = blockLines.findIndex(line => fieldRe('args').test(line));
  if (argsLineIndex >= 0) {
    const inline = fieldRe('args').exec(blockLines[argsLineIndex])[1].trim();
    if (inline.startsWith('[')) {
      try {
        const parsed = JSON.parse(inline);
        if (Array.isArray(parsed)) args.push(...parsed.map(String));
      } catch (_) {}
    } else if (!inline || inline === '[]') {
      const argsIndent = blockLines[argsLineIndex].match(/^\s*/)[0].length;
      for (let j = argsLineIndex + 1; j < blockLines.length; j += 1) {
        const line = blockLines[j];
        if (!line.trim()) continue;
        const indent = line.match(/^\s*/)[0].length;
        if (indent <= argsIndent) break;
        const match = /^\s*-\s+(.*)$/.exec(line);
        if (match) args.push(parseYamlScalar(match[1]));
      }
    }
  }

  const env = {};
  const envLineIndex = blockLines.findIndex(line => fieldRe('env').test(line));
  if (envLineIndex >= 0) {
    const inline = fieldRe('env').exec(blockLines[envLineIndex])[1].trim();
    if (inline.startsWith('{')) {
      try {
        const parsed = JSON.parse(inline);
        if (parsed && typeof parsed === 'object') Object.assign(env, parsed);
      } catch (_) {}
    } else if (!inline || inline === '{}') {
      const envIndent = blockLines[envLineIndex].match(/^\s*/)[0].length;
      for (let j = envLineIndex + 1; j < blockLines.length; j += 1) {
        const line = blockLines[j];
        if (!line.trim()) continue;
        const indent = line.match(/^\s*/)[0].length;
        if (indent <= envIndent) break;
        const match = /^\s*([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.exec(line);
        if (match) env[match[1]] = parseYamlScalar(match[2]);
      }
    }
  }

  return { found: true, command, args, env };
}

export function inspectContinueYamlConfig(configPath = getContinueYamlPath(WORKSPACE_ROOT)) {
  if (!existsSync(configPath)) {
    return { configured: false, valid: false, path: configPath, reason: 'not found' };
  }
  try {
    const content = readFileSync(configPath, 'utf8');
    const validation = validateYaml(content);
    if (!validation.valid) {
      return { configured: true, valid: false, path: configPath, reason: `invalid YAML: ${validation.error}` };
    }
    const parsed = parseContinueYamlServer(content);
    if (!parsed.found) {
      return { configured: false, valid: false, path: configPath, reason: 'scopekeep server missing' };
    }
    if (!parsed.command) {
      return { configured: true, valid: false, path: configPath, reason: 'scopekeep server is missing "command"' };
    }
    return {
      configured: true,
      valid: true,
      path: configPath,
      command: parsed.command,
      args: parsed.args || [],
      env: parsed.env || {}
    };
  } catch (error) {
    return { configured: true, valid: false, path: configPath, reason: error.message };
  }
}

export function inspectAiderConfig(configPath = join(homedir(), '.aider.conf.yml')) {
  if (!existsSync(configPath)) {
    return { configured: false, valid: false, path: configPath, reason: 'not found' };
  }
  try {
    const content = readFileSync(configPath, 'utf8');
    if (content.trim()) {
      const validation = validateYaml(content);
      if (!validation.valid) {
        return { configured: true, valid: false, path: configPath, reason: `invalid YAML: ${validation.error}` };
      }
    }
    if (!content.includes('name: scopekeep')) {
      return { configured: false, valid: false, path: configPath, reason: 'scopekeep MCP entry missing' };
    }
    const cmdMatch = content.match(/name:\s*scopekeep[\s\S]*?cmd:\s*"?([^"\r\n]+)"?/);
    return { configured: true, valid: true, path: configPath, command: cmdMatch ? cmdMatch[1].trim() : undefined };
  } catch (error) {
    return { configured: true, valid: false, path: configPath, reason: error.message };
  }
}

export function inspectCodexConfig(configPath = getCodexConfigPath()) {
  if (!existsSync(configPath)) {
    return { configured: false, valid: false, path: configPath, reason: 'not found' };
  }
  try {
    const content = readFileSync(configPath, 'utf8');
    const validation = validateToml(content);
    if (!validation.valid) {
      return { configured: true, valid: false, path: configPath, reason: `invalid TOML: ${validation.error}` };
    }
    const parsed = parseCodexServerSection(content);
    if (!parsed.found) {
      return { configured: false, valid: false, path: configPath, reason: 'scopekeep server missing' };
    }
    if (!parsed.command) {
      return { configured: true, valid: false, path: configPath, reason: 'scopekeep server is missing "command"' };
    }
    return {
      configured: true,
      valid: true,
      path: configPath,
      command: parsed.command,
      args: parsed.args || [],
      env: parsed.env || {}
    };
  } catch (error) {
    return { configured: true, valid: false, path: configPath, reason: error.message };
  }
}

export function inspectWindsurfConfig(home = homedir(), workspaceRoot = WORKSPACE_ROOT) {
  const candidates = [
    getWindsurfConfigPath(home),
    join(home, '.config', 'devin', 'mcp_config.json'),
    join(workspaceRoot, '.devin', 'mcp_config.json')
  ];
  const configPath = candidates.find(path => existsSync(path)) || candidates[0];
  return inspectJsonMcpConfig(configPath, 'mcpServers', 'Windsurf');
}

export function inspectGeminiCliConfig(configPath = getGeminiCliConfigPath()) {
  return inspectJsonMcpConfig(configPath, 'mcpServers', 'Gemini CLI');
}

export function inspectAntigravityConfig(home = homedir(), workspaceRoot = WORKSPACE_ROOT) {
  const candidates = [
    getAntigravityConfigPath(home),
    getAntigravityWorkspaceConfigPath(workspaceRoot)
  ];
  const configPath = candidates.find(path => existsSync(path)) || candidates[0];
  return inspectJsonMcpConfig(configPath, 'mcpServers', 'Antigravity');
}

export function inspectZedConfig(configPath = getZedConfigPath()) {
  if (!existsSync(configPath)) {
    return { configured: false, valid: false, path: configPath, reason: 'not found' };
  }
  try {
    const config = parseJsonc(readFileSync(configPath, 'utf8'));
    const server = config?.context_servers?.scopekeep;
    if (!server) return { configured: false, valid: false, path: configPath, reason: 'scopekeep server missing' };
    let command;
    let args = [];
    let env = {};
    if (server.command && typeof server.command === 'object') {
      command = server.command.path;
      args = server.command.args || [];
      env = server.command.env || {};
    } else {
      command = server.command;
      args = server.args || [];
      env = server.env || {};
    }
    if (!command) {
      return { configured: true, valid: false, path: configPath, reason: 'scopekeep server is missing "command"' };
    }
    return { configured: true, valid: true, path: configPath, command, args, env };
  } catch (error) {
    return { configured: true, valid: false, path: configPath, reason: `invalid JSONC: ${error.message}` };
  }
}

export function inspectClineConfig(home = homedir()) {
  const existing = getClineConfigPaths(home).find(path => existsSync(path));
  const configPath = existing || resolveClineConfigPath(home);
  return inspectJsonMcpConfig(configPath, 'mcpServers', 'Cline');
}

export function inspectRooConfig(home = homedir()) {
  const existing = getRooConfigPaths(home).find(path => existsSync(path));
  const configPath = existing || resolveRooConfigPath(home);
  return inspectJsonMcpConfig(configPath, 'mcpServers', 'Roo Code');
}

export function inspectOpenCodeConfig(workspaceRoot = WORKSPACE_ROOT) {
  const configPath = getOpenCodeConfigPath(workspaceRoot);
  if (!existsSync(configPath)) {
    return { configured: false, valid: false, path: configPath, reason: 'not found' };
  }
  try {
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return { configured: true, valid: false, path: configPath, reason: 'opencode.json must contain a JSON object' };
    }
    const server = config?.mcp?.scopekeep;
    if (!server) {
      return { configured: false, valid: false, path: configPath, reason: 'OpenCode scopekeep server missing' };
    }
    if (server.type !== undefined && server.type !== 'local') {
      return { configured: true, valid: false, path: configPath, reason: `OpenCode scopekeep server must use type "local" (found "${server.type}")` };
    }
    if (!Array.isArray(server.command) || server.command.length === 0 || typeof server.command[0] !== 'string' || !server.command[0].trim()) {
      return { configured: true, valid: false, path: configPath, reason: 'OpenCode scopekeep server "command" must be a non-empty string array' };
    }
    return {
      configured: true,
      valid: true,
      path: configPath,
      command: server.command[0],
      args: server.command.slice(1),
      env: server.environment || {}
    };
  } catch (error) {
    return { configured: true, valid: false, path: configPath, reason: `invalid JSON: ${error.message}` };
  }
}

function resolveExecutableOnPath(cmd) {
  if (!cmd) return null;
  if (isAbsolute(cmd)) return existsSync(cmd) ? cmd : null;
  const finder = process.platform === 'win32' ? 'where' : 'which';
  const res = spawnSync(finder, [cmd], {
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true
  });
  if (res.status !== 0) return null;
  const first = String(res.stdout || '').trim().split(/\r?\n/).find(Boolean);
  return first ? first.trim() : null;
}

export function resolveEditorLaunchNode(command) {
  if (!command || typeof command !== 'string') return null;
  const trimmed = command.trim();
  if (/(^|[\\/])node(\.exe)?$/i.test(trimmed)) {
    return isAbsolute(trimmed) ? trimmed : resolveExecutableOnPath(trimmed);
  }
  if (/(^|[\\/])npx(\.cmd|\.exe)?$/i.test(trimmed)) {
    const npxPath = isAbsolute(trimmed) ? trimmed : resolveExecutableOnPath(trimmed);
    if (npxPath) {
      const sibling = join(dirname(npxPath), process.platform === 'win32' ? 'node.exe' : 'node');
      if (existsSync(sibling)) return sibling;
    }
    return resolveExecutableOnPath(process.platform === 'win32' ? 'node.exe' : 'node');
  }
  return null;
}

function probeNodeBinaryLoadsNativeSqlite(nodeBin) {
  if (!nodeBin || !existsSync(nodeBin)) {
    return { ok: false, detail: `Node binary not found: ${nodeBin || '(unresolved)'}` };
  }
  let addonEntry;
  try {
    addonEntry = createRequire(import.meta.url).resolve('better-sqlite3-multiple-ciphers');
  } catch (err) {
    return { ok: false, detail: `better-sqlite3-multiple-ciphers not resolvable: ${err.message}` };
  }
  const script = `const D = require(${JSON.stringify(addonEntry)}); const db = new D(':memory:'); db.close(); console.log(JSON.stringify({ node: process.version, abi: process.versions.modules }));`;
  const res = spawnSync(nodeBin, ['-e', script], {
    encoding: 'utf8',
    timeout: 10000,
    windowsHide: true
  });
  if (res.status === 0) {
    try {
      const parsed = JSON.parse(String(res.stdout || '').trim().split(/\r?\n/).pop() || '{}');
      return { ok: true, detail: `${nodeBin} (${parsed.node || 'node'}, ABI ${parsed.abi || '?'})` };
    } catch (_) {
      return { ok: true, detail: nodeBin };
    }
  }
  const errLine = String(res.stderr || res.stdout || `exit ${res.status}`).trim().split(/\r?\n/).find(l => /NODE_MODULE_VERSION|ERR_DLOPEN_FAILED|Error:/i.test(l))
    || String(res.stderr || res.stdout || `exit ${res.status}`).trim().split(/\r?\n/)[0];
  return { ok: false, detail: `${nodeBin}: ${errLine}` };
}

function inspectCursorAgentStatus() {
  const bin = process.platform === 'win32' ? 'cursor-agent.cmd' : 'cursor-agent';
  const res = spawnSync(bin, ['mcp', 'list'], {
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true,
    shell: process.platform === 'win32'
  });
  if (res.error || res.status !== 0) {
    return { available: false, status: 'unavailable', line: '' };
  }
  const lines = String(res.stdout || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const scopeLine = lines.find(l => /\bscopekeep\b/i.test(l));
  if (!scopeLine) {
    return { available: true, status: 'missing', line: '' };
  }
  if (/not loaded|needs approval|disabled|pending/i.test(scopeLine)) {
    return { available: true, status: 'needs_approval', line: scopeLine };
  }
  if (/\bready\b|\bconnected\b|\benabled\b|\bloaded\b/i.test(scopeLine)) {
    return { available: true, status: 'ready', line: scopeLine };
  }
  return { available: true, status: 'unknown', line: scopeLine };
}

export function detectWsl2(procVersionPath = process.env.SCOPEKEEP_PROC_VERSION_PATH || '/proc/version') {
  if (process.platform !== 'linux' && !process.env.SCOPEKEEP_PROC_VERSION_PATH) return false;
  try {
    if (!existsSync(procVersionPath)) return false;
    const raw = readFileSync(procVersionPath, 'utf8');
    return /microsoft|wsl/i.test(raw);
  } catch (_) {
    return false;
  }
}

export function findLaunchConfigIssues(configuredEntries, options = {}) {
  const platform = options.platform || process.platform;
  const exists = options.exists || existsSync;
  const issues = [];
  for (const [editorName, entry, opts = {}] of configuredEntries) {
    const cmd = String(entry?.command || '').trim();
    const args = Array.isArray(entry?.args) ? entry.args.map(a => String(a)) : [];
    const isGlobal = Boolean(opts.globalConfig);

    if (/^(npx|node)(\.cmd|\.exe)?$/i.test(cmd)) {
      issues.push(`${editorName} uses bare "${cmd}" (fails in GUI apps with minimal PATH or Windows shell:false); re-run \`scopekeep init\``);
    } else if ((platform === 'win32' || /^[A-Za-z]:\\/.test(cmd)) && /\.(cmd|bat)$/i.test(cmd)) {
      issues.push(`${editorName} points at "${cmd}" (direct spawn with shell:false throws EINVAL on Windows); re-run \`scopekeep init\``);
    } else if (isAbsolute(cmd) && !exists(cmd)) {
      issues.push(`${editorName} command path does not exist ("${cmd}"); re-run \`scopekeep init\``);
    }

    const firstArg = args[0] || '';
    if (/[\\/]_npx[\\/]/i.test(firstArg)) {
      issues.push(`${editorName} points at transient npx cache path "${firstArg}" (no persistent launcher resolved); install @zainbaluch/scopekeep globally or re-run \`scopekeep init\``);
    } else if (/\.(c|m)?js$/i.test(firstArg) && isAbsolute(firstArg) && !exists(firstArg)) {
      issues.push(`${editorName} entrypoint does not exist ("${firstArg}"); re-run \`scopekeep init\``);
    }

    const wsRoot = entry?.env?.SCOPEKEEP_WORKSPACE_ROOT;
    if (isGlobal && typeof wsRoot === 'string' && /\$\{[^}]+\}/.test(wsRoot)) {
      issues.push(`${editorName} global config has unexpanded "${wsRoot}" in SCOPEKEEP_WORKSPACE_ROOT; re-run \`scopekeep init\` to write a concrete workspace path`);
    }
  }
  return issues;
}

function checkEditorConfig(check, label, inspection, initFlag, isDetected = false) {
  if (!inspection.configured) {
    if (!isDetected) {
      check(label, false, 'not detected (skipped)', 'info');
      return;
    }
    const reason = inspection.reason === 'not found' ? 'not configured' : (inspection.reason || 'not configured');
    check(
      label,
      false,
      `${inspection.path}: ${reason}`,
      'warning',
      `Run \`scopekeep init --mcp=${initFlag}\` to configure this editor.`
    );
    return;
  }
  check(
    label,
    inspection.valid,
    inspection.valid ? inspection.path : `${inspection.path}: ${inspection.reason}`,
    'error',
    `Re-run \`scopekeep init --mcp=${initFlag}\` after fixing or removing the broken config.`
  );
}

function probeMcpStartup({ timeoutMs = 12000 } = {}) {
  return new Promise((resolveProbe) => {
    const indexPath = resolve(import.meta.dirname, '..', 'index.js');
    const child = spawn(process.execPath, [indexPath], {
      cwd: WORKSPACE_ROOT,
      env: {
        ...process.env,
        SCOPEKEEP_WORKSPACE_ROOT: WORKSPACE_ROOT,
        SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: process.env.SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS || '1'
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
    let buf = '';
    let stderr = '';
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      try { child.stdin.end(); } catch (_) {}
      try { child.kill('SIGTERM'); } catch (_) {}
      setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} }, 500).unref?.();
      resolveProbe(result);
    };
    const timer = setTimeout(() => finish({ ok: false, detail: `MCP server startup timed out after ${timeoutMs}ms. stderr: ${stderr.slice(-400)}` }), timeoutMs);
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id === 1 && msg.error) {
            clearTimeout(timer);
            finish({ ok: false, detail: `initialize failed: ${msg.error.message || JSON.stringify(msg.error)}` });
            return;
          }
          if (msg.id === 1 && msg.result) {
            child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
            child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
          }
          if (msg.id === 2) {
            clearTimeout(timer);
            const tools = msg.result?.tools;
            if (Array.isArray(tools) && tools.length > 0) {
              finish({ ok: true, detail: `stdio initialize + tools/list returned ${tools.length} tool(s)` });
            } else {
              finish({ ok: false, detail: `tools/list returned no tools: ${line}` });
            }
          }
        } catch (_) {}
      }
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      finish({ ok: false, detail: err.message });
    });
    child.on('exit', (code) => {
      if (!settled) {
        clearTimeout(timer);
        finish({ ok: false, detail: `MCP server exited ${code} before tools/list. stderr: ${stderr.slice(-400)}` });
      }
    });
    child.stdin.write(JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'scopekeep-doctor', version: ROOT_PACKAGE.version } }
    }) + '\n');
  });
}

function detectEditors(homeDir = homedir()) {
  const found = [];
  if (detectCursorInstalled(homeDir)) found.push('cursor');
  if (existsSync(join(homeDir, '.claude'))) found.push('claude-code');
  if (existsSync(dirname(getClaudeDesktopConfigPath()))) found.push('claude-desktop');
  if (
    existsSync(join(homeDir, '.continue')) ||
    existsSync(join(homeDir, '.continue', 'config.json')) ||
    existsSync(join(WORKSPACE_ROOT, '.continue'))
  ) found.push('continue');

  const geminiDir = join(homeDir, '.gemini');
  if (existsSync(join(geminiDir, 'settings.json')) || (existsSync(geminiDir) && !existsSync(join(geminiDir, 'config')))) {
    found.push('gemini-cli');
  }
  if (existsSync(join(geminiDir, 'config')) || existsSync(getAntigravityWorkspaceConfigPath(WORKSPACE_ROOT))) {
    found.push('antigravity');
  }

  if (existsSync(join(homeDir, '.codex')) || existsSync(dirname(getCodexConfigPath(homeDir)))) {
    found.push('codex');
  }
  if (
    existsSync(join(homeDir, '.codeium', 'windsurf')) ||
    existsSync(join(homeDir, '.config', 'devin')) ||
    existsSync(join(WORKSPACE_ROOT, '.devin'))
  ) found.push('windsurf');
  if (existsSync(join(homeDir, '.config', 'zed')) || existsSync(join(homeDir, 'Library', 'Application Support', 'Zed'))) {
    found.push('zed');
  }
  if (getClineConfigPaths(homeDir).some(path => existsSync(path)) || existsSync(join(homeDir, '.cline'))) {
    found.push('cline');
  }
  if (getRooConfigPaths(homeDir).some(path => existsSync(path))) {
    found.push('roo');
  }
  if (existsSync(join(homeDir, '.aider.conf.yml'))) found.push('aider');
  if (
    existsSync(getOpenCodeConfigPath(WORKSPACE_ROOT)) ||
    existsSync(join(homeDir, '.config', 'opencode')) ||
    commandVersion(process.platform === 'win32' ? 'opencode.cmd' : 'opencode').ok
  ) {
    found.push('opencode');
  }
  const vscode = commandVersion(process.platform === 'win32' ? 'code.cmd' : 'code');
  if (vscode.ok) found.push('vscode');
  return found;
}

export function inspectVSCodeConfig(workspaceRoot = WORKSPACE_ROOT) {
  const nativePath = join(workspaceRoot, '.mcp.json');
  const legacyPath = join(workspaceRoot, '.vscode', 'mcp.json');
  let configPath;
  let containerKey;
  if (existsSync(nativePath)) {
    configPath = nativePath;
    containerKey = 'mcpServers';
  } else if (existsSync(legacyPath)) {
    configPath = legacyPath;
    containerKey = 'servers';
  } else {
    return { configured: false, valid: false, path: legacyPath, reason: 'not found' };
  }

  try {
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    const server = config?.[containerKey]?.scopekeep;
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
      if (/npx-cli\.js$/i.test(target)) {
        const scopedPkg = args.find(a => a === SCOPED_PACKAGE_NAME || a.startsWith(`${SCOPED_PACKAGE_NAME}@`));
        if (scopedPkg && !isPinnedSemverSpec(scopedPkg, SCOPED_PACKAGE_NAME)) {
          return {
            ...base,
            valid: false,
            reason: `unpinned package "${scopedPkg}" auto-upgrades on every start; pin ${PINNED_PACKAGE_SPEC} by re-running \`npx -y ${PINNED_PACKAGE_SPEC} init --mcp=vscode\``
          };
        }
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
    return { configured: true, valid: false, path: configPath, reason: `invalid JSON: ${error.message}` };
  }
}

function inspectInstalledClaudeHookLauncher(settings, homeDir) {
  const candidatePaths = new Set();
  const defaultHookPath = join(getScopeKeepDir(homeDir), 'hooks', 'persyst-hook.js');
  if (existsSync(defaultHookPath)) candidatePaths.add(defaultHookPath);

  const sessionStartGroups = Array.isArray(settings?.hooks?.SessionStart)
    ? settings.hooks.SessionStart
    : [];
  for (const group of sessionStartGroups) {
    for (const h of group?.hooks || []) {
      if (!isScopeKeepHookCommand(h?.command)) continue;
      const quoted = String(h.command).match(/"([^"]*(?:persyst-hook|scopekeep-hook)[^"]*)"/);
      if (quoted && quoted[1]) candidatePaths.add(quoted[1]);
    }
  }

  for (const hookFile of candidatePaths) {
    if (!existsSync(hookFile)) continue;
    try {
      const content = readFileSync(hookFile, 'utf8');
      const match = content.match(/persystPathOverride\s*\?\?\s*'([^']*)'/);
      if (!match) continue;
      const bakedPath = match[1];
      if (!bakedPath || bakedPath.startsWith('{{')) continue;
      if (/[\\/]_npx[\\/]/i.test(bakedPath)) {
        return `installed hook (${hookFile}) bakes transient npx cache path "${bakedPath}"; re-run \`scopekeep setup\``;
      }
      if (!existsSync(bakedPath)) {
        return `installed hook (${hookFile}) bakes missing entrypoint "${bakedPath}"; re-run \`scopekeep setup\``;
      }
    } catch (_) {}
  }
  return null;
}

export function inspectClaudeHooks(homeDir = homedir()) {
  const settingsPath = join(homeDir, '.claude', 'settings.json');
  if (!existsSync(settingsPath)) {
    return {
      configured: false,
      compaction_ready: false,
      has_legacy_post_compact: false,
      hook_launcher_issue: null,
      path: settingsPath,
      reason: 'not found (run `scopekeep setup` if you use Claude Code)'
    };
  }

  try {
    const settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
    const hookLauncherIssue = inspectInstalledClaudeHookLauncher(settings, homeDir);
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
        hook_launcher_issue: hookLauncherIssue,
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
        hook_launcher_issue: hookLauncherIssue,
        path: settingsPath,
        reason: 'SessionStart matcher excludes "compact"; re-run `scopekeep setup` for compaction re-injection'
      };
    }

    if (hasLegacyPostCompact) {
      return {
        configured: true,
        compaction_ready: false,
        has_legacy_post_compact: true,
        hook_launcher_issue: hookLauncherIssue,
        path: settingsPath,
        reason: 'only legacy PostCompact is registered (cannot inject context); re-run `scopekeep setup`'
      };
    }

    return {
      configured: false,
      compaction_ready: false,
      has_legacy_post_compact: false,
      hook_launcher_issue: hookLauncherIssue,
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

export async function collectDoctorReport() {
  let failures = 0;
  let warnings = 0;
  const report = [];

  const check = (label, passed, detail, severity = 'error', fix = '') => {
    const state = passed
      ? 'PASS'
      : severity === 'info'
        ? 'INFO'
        : severity === 'warning'
          ? 'WARN'
          : 'FAIL';
    report.push({ label, state, detail, fix: (passed || severity === 'info') ? '' : fix });
    if (!passed && severity === 'warning') warnings += 1;
    if (!passed && severity !== 'warning' && severity !== 'info') failures += 1;
  };

  try {
    const engines = parseEnginesNode();
    check(
      'Node.js',
      nodeVersionSupported(),
      `v${process.versions.node}; requires ${engines.raw}`,
      'error',
      `Install Node.js ${engines.raw} from https://nodejs.org and re-run doctor.`
    );

    const npmProbe = commandVersion(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['-v']);
    check(
      'npm',
      npmProbe.ok,
      npmProbe.ok
        ? `npm ${npmProbe.detail}`
        : `${npmProbe.detail || 'npm not found on PATH'} (optional when running ScopeKeep directly; needed for npx/package installs)`,
      'warning',
      'Install npm with Node.js or add npm to PATH if you launch ScopeKeep via npx.'
    );

    const gitProbe = commandVersion('git');
    check(
      'git',
      gitProbe.ok,
      gitProbe.ok ? gitProbe.detail : gitProbe.detail,
      'error',
      'Install Git from https://git-scm.com and ensure `git` is on PATH.'
    );

    const dataProbe = probeDataDirWritable(getScopeKeepDir());
    check(
      'Data dir write',
      dataProbe.ok,
      dataProbe.detail,
      'error',
      'Fix permissions on the ScopeKeep data directory (default ~/.scopekeep) or set SCOPEKEEP_DIR to a writable path.'
    );

    const driverProbe = probeSqliteDriver();
    const nodeSqliteProbe = probeNodeSqlite();
    const activeDriver = driverProbe.driver || ACTIVE_SQLITE_DRIVER || 'sqlite-wasm-cipher';
    if (driverProbe.ok) {
      const driverDetail = driverProbe.driver === 'sqlite-wasm-cipher'
        ? `sqlite-wasm-cipher (WASM, ABI-independent${driverProbe.sqliteVersion ? `, SQLite ${driverProbe.sqliteVersion}` : ''})`
        : `${driverProbe.driver} loaded for ${process.version}`;
      check('SQLite driver', true, driverDetail);
    } else {
      check(
        'SQLite driver',
        false,
        driverProbe.abiMismatch
          ? `ABI mismatch for NODE_MODULE_VERSION ${process.versions.modules}; ${nodeSqliteProbe.ok ? 'built-in node:sqlite fallback is available for unencrypted databases' : 'no fallback driver is available'}. Remove SCOPEKEEP_SQLITE_DRIVER=native to use WASM, or rebuild better-sqlite3-multiple-ciphers.`
          : `SQLite driver failed to load (${driverProbe.error?.message || driverProbe.error})`,
        nodeSqliteProbe.ok ? 'warning' : 'error',
        'Unset SCOPEKEEP_SQLITE_DRIVER to use the default ABI-independent sqlite-wasm-cipher driver, or run `npm rebuild better-sqlite3-multiple-ciphers`.'
      );
    }

    const activeVecBackend = activeDriver === 'sqlite-wasm-cipher'
      ? 'js-blob'
      : (VECTOR_BACKEND || (probeOptionalSqliteVec().ok ? 'sqlite-vec' : 'js-blob'));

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
    check(
      'Workspace access',
      writable,
      WORKSPACE_ROOT,
      'error',
      'Grant read/write access to the workspace directory, or set SCOPEKEEP_WORKSPACE_ROOT to a writable path.'
    );

    try {
      const integrity = db.pragma('quick_check', { simple: true });
      check('SQLite integrity', integrity === 'ok', String(integrity));
      let missingVectors = 0;
      try {
        const missingRow = db.prepare(
          'SELECT COUNT(*) AS missing FROM memories WHERE valid_until IS NULL AND workspace_id = ? AND id NOT IN (SELECT rowid FROM memories_vec)'
        ).get(WORKSPACE_ID);
        missingVectors = Number(missingRow?.missing || 0);
      } catch (_) {}
      if (missingVectors > 0) {
        check(
          'Vector backend',
          false,
          `${activeVecBackend} (${missingVectors} active memory(ies) missing vector embeddings)`,
          'warning',
          'Start the ScopeKeep MCP server once so missing vector embeddings backfill automatically.'
        );
      } else {
        check(
          'Vector backend',
          true,
          activeVecBackend === 'js-blob'
            ? 'js-blob (portable pure-JS vector search)'
            : 'sqlite-vec'
        );
      }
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
      check(
        'Vector backend',
        true,
        activeVecBackend === 'js-blob'
          ? 'js-blob (portable pure-JS vector search)'
          : 'sqlite-vec'
      );
      check('Database encryption', false, 'database could not be opened', 'warning');
    }

    const detected = detectEditors();
    const detectedSet = new Set(detected);
    check(
      'Editors detected',
      true,
      detected.length ? detected.join(', ') : 'none detected (run init --mcp=<editor> to configure one)',
      'info'
    );

    const vscode = inspectVSCodeConfig();
    if (!vscode.configured) {
      if (detectedSet.has('vscode')) {
        const reason = vscode.reason === 'not found' ? 'not configured' : (vscode.reason || 'not configured');
        check(
          'VS Code MCP',
          false,
          `${vscode.path}: ${reason}`,
          'warning',
          'Run `scopekeep init --mcp=vscode` to configure VS Code.'
        );
      } else {
        check('VS Code MCP', false, 'not detected (skipped)', 'info');
      }
    } else {
      check(
        'VS Code MCP',
        vscode.valid,
        vscode.valid ? vscode.path : `${vscode.path}: ${vscode.reason}`,
        'error',
        'Re-run `scopekeep init --mcp=vscode` after fixing or removing the broken .vscode/mcp.json.'
      );
    }

    const cursorInspection = inspectJsonMcpConfig(join(homedir(), '.cursor', 'mcp.json'), 'mcpServers', 'Cursor');
    if (cursorInspection.configured && cursorInspection.valid) {
      const cursorAgent = inspectCursorAgentStatus();
      if (cursorAgent.available && cursorAgent.status === 'needs_approval') {
        check(
          'Cursor MCP',
          false,
          `${cursorInspection.path} (cursor-agent: needs approval)`,
          'warning',
          'In Cursor CLI run `cursor-agent mcp enable scopekeep`. In the Cursor app, enable it under MCP settings.'
        );
      } else if (cursorAgent.available && cursorAgent.status === 'ready') {
        check('Cursor MCP', true, `${cursorInspection.path} (cursor-agent: ready)`);
      } else {
        check('Cursor MCP', true, cursorInspection.path);
      }
    } else {
      checkEditorConfig(check, 'Cursor MCP', cursorInspection, 'cursor', detectedSet.has('cursor'));
    }

    const home = homedir();
    const claudeCodeInspection = inspectJsonMcpConfig(join(home, '.claude.json'), 'mcpServers', 'Claude Code');
    const claudeDesktopInspection = inspectJsonMcpConfig(getClaudeDesktopConfigPath(home), 'mcpServers', 'Claude Desktop');
    const continueYamlPath = getContinueYamlPath(WORKSPACE_ROOT);
    const continueLegacyPath = getContinueLegacyConfigPath(home);
    const continueInspection = existsSync(continueYamlPath)
      ? inspectContinueYamlConfig(continueYamlPath)
      : existsSync(continueLegacyPath)
        ? inspectContinueConfig(continueLegacyPath)
        : inspectContinueYamlConfig(continueYamlPath);
    const geminiInspection = inspectGeminiCliConfig(getGeminiCliConfigPath(home));
    const antigravityInspection = inspectAntigravityConfig(home);
    const codexInspection = inspectCodexConfig(getCodexConfigPath(home));
    const windsurfInspection = inspectWindsurfConfig(home);
    const zedInspection = inspectZedConfig(getZedConfigPath(home));
    const clineInspection = inspectClineConfig(home);
    const rooInspection = inspectRooConfig(home);
    const aiderInspection = inspectAiderConfig(join(home, '.aider.conf.yml'));
    const openCodeInspection = inspectOpenCodeConfig(WORKSPACE_ROOT);

    checkEditorConfig(check, 'Claude Code MCP', claudeCodeInspection, 'claude-code', detectedSet.has('claude-code'));
    checkEditorConfig(check, 'Claude Desktop', claudeDesktopInspection, 'claude-desktop', detectedSet.has('claude-desktop'));
    checkEditorConfig(check, 'Continue MCP', continueInspection, 'continue', detectedSet.has('continue'));
    checkEditorConfig(check, 'Gemini MCP', geminiInspection, 'gemini-cli', detectedSet.has('gemini-cli'));
    checkEditorConfig(check, 'Antigravity MCP', antigravityInspection, 'antigravity', detectedSet.has('antigravity'));
    checkEditorConfig(check, 'Aider MCP', aiderInspection, 'aider', detectedSet.has('aider'));
    checkEditorConfig(check, 'Codex MCP', codexInspection, 'codex', detectedSet.has('codex'));
    checkEditorConfig(check, 'Windsurf MCP', windsurfInspection, 'windsurf', detectedSet.has('windsurf'));
    checkEditorConfig(check, 'Zed MCP', zedInspection, 'zed', detectedSet.has('zed'));
    checkEditorConfig(check, 'Cline MCP', clineInspection, 'cline', detectedSet.has('cline'));
    checkEditorConfig(check, 'Roo MCP', rooInspection, 'roo', detectedSet.has('roo'));
    checkEditorConfig(check, 'OpenCode MCP', openCodeInspection, 'opencode', detectedSet.has('opencode'));

    const configuredEditorEntries = [
      ['VS Code', vscode, { globalConfig: false, guiClient: true }],
      ['Cursor', cursorInspection, { globalConfig: true, guiClient: true }],
      ['Claude Code', claudeCodeInspection, { globalConfig: true, guiClient: false }],
      ['Claude Desktop', claudeDesktopInspection, { globalConfig: true, guiClient: true }],
      ['Continue', continueInspection, { globalConfig: continueInspection.path === continueLegacyPath, guiClient: true }],
      ['Gemini', geminiInspection, { globalConfig: true, guiClient: false }],
      ['Antigravity', antigravityInspection, { globalConfig: true, guiClient: true }],
      ['Aider', aiderInspection, { globalConfig: true, guiClient: false }],
      ['Codex', codexInspection, { globalConfig: true, guiClient: false }],
      ['Windsurf', windsurfInspection, { globalConfig: true, guiClient: true }],
      ['Zed', zedInspection, { globalConfig: true, guiClient: true }],
      ['Cline', clineInspection, { globalConfig: true, guiClient: true }],
      ['Roo', rooInspection, { globalConfig: true, guiClient: true }],
      ['OpenCode', openCodeInspection, { globalConfig: false, guiClient: false }]
    ].filter(([, entry]) => entry.configured && entry.valid && entry.command);

    const launchIssues = findLaunchConfigIssues(configuredEditorEntries);
    if (launchIssues.length > 0) {
      check(
        'Editor launch config',
        false,
        launchIssues.join('; '),
        'warning',
        'Re-run `scopekeep init` so editor configs use an absolute Node.js path and concrete workspace paths for global configs.'
      );
    } else if (configuredEditorEntries.length > 0) {
      check(
        'Editor launch config',
        true,
        `${configuredEditorEntries.length} configured editor(s) use hardened absolute launch paths`
      );
    } else {
      check('Editor launch config', false, 'no configured editors (skipped)', 'info');
    }

    if (detectWsl2()) {
      check(
        'WSL2 environment',
        true,
        'WSL2 detected — for Windows editors launching WSL2 workspaces, use wsl.exe guidance in docs/windows-wsl.md',
        'info'
      );
    }

    if (configuredEditorEntries.length === 0) {
      check('Editor Node ABI', false, 'no configured editors (skipped)', 'info');
    } else if (driverProbe.abiIndependent) {
      const missingNodes = [];
      for (const [editorName, entry] of configuredEditorEntries) {
        const launchNode = resolveEditorLaunchNode(entry.command);
        if (launchNode && !existsSync(launchNode)) {
          missingNodes.push(`${editorName} (Node binary not found: ${launchNode})`);
        }
      }
      if (missingNodes.length > 0) {
        check(
          'Editor Node ABI',
          false,
          missingNodes.join('; '),
          'warning',
          'Re-run `scopekeep init` so editor configs point to an existing Node.js binary.'
        );
      } else {
        check(
          'Editor Node ABI',
          true,
          `${configuredEditorEntries.length} configured editor(s) verified (ABI-independent via ${activeDriver})`
        );
      }
    } else {
      const abiMismatches = [];
      const probedCache = new Map();
      for (const [editorName, entry] of configuredEditorEntries) {
        const launchNode = resolveEditorLaunchNode(entry.command);
        if (!launchNode) continue;
        let probe = probedCache.get(launchNode);
        if (!probe) {
          probe = probeNodeBinaryLoadsNativeSqlite(launchNode);
          probedCache.set(launchNode, probe);
        }
        if (!probe.ok) {
          abiMismatches.push(`${editorName} (${probe.detail})`);
        }
      }
      if (abiMismatches.length > 0) {
        check(
          'Editor Node ABI',
          false,
          abiMismatches.join('; '),
          'warning',
          'Re-run `scopekeep init` with the desired Node.js (so configs pin its absolute path) or run `npm rebuild better-sqlite3-multiple-ciphers`.'
        );
      } else {
        check(
          'Editor Node ABI',
          true,
          `${configuredEditorEntries.length} configured editor(s) verified against native SQLite addon`
        );
      }
    }
    if (vscode.configured) {
      check(
        'Portable boundary',
        vscode.portable_root,
        vscode.portable_root ? '${workspaceFolder}' : 'SCOPEKEEP_WORKSPACE_ROOT is not portable',
        'warning'
      );
    }

    const claudeHooks = inspectClaudeHooks();
    if (claudeHooks.compaction_ready && !claudeHooks.hook_launcher_issue) {
      check('Claude compaction', true, `${claudeHooks.path} (${claudeHooks.reason})`);
    } else if (claudeHooks.hook_launcher_issue) {
      check(
        'Claude compaction',
        false,
        claudeHooks.hook_launcher_issue,
        'warning',
        'Re-run `scopekeep setup` from a persistent install so the hook launcher points at a valid entrypoint.'
      );
    } else if (detectedSet.has('claude-code') || existsSync(claudeHooks.path)) {
      check(
        'Claude compaction',
        false,
        `${claudeHooks.path}: ${claudeHooks.reason}`,
        'warning',
        'Run `scopekeep setup` to register the Claude Code SessionStart hook.'
      );
    } else {
      check('Claude compaction', false, 'Claude Code not detected (skipped)', 'info');
    }

    const hookPath = resolvePostCommitHookPath(WORKSPACE_ROOT);
    const inGitRepo = existsSync(join(WORKSPACE_ROOT, '.git')) || existsSync(join(WORKSPACE_ROOT, '.husky'));
    const hookInstalled = existsSync(hookPath) && readFileSync(hookPath, 'utf8').includes('ScopeKeep Git Commit Ingestion Hook');
    check(
      'Git post-commit hook',
      hookInstalled || !inGitRepo,
      hookInstalled
        ? hookPath
        : inGitRepo
          ? `${hookPath}: ScopeKeep hook not installed`
          : 'not a git repository',
      'warning',
      'Re-run `scopekeep init` without --no-hook inside the git repository.'
    );

    const mcp = await probeMcpStartup();
    check(
      'MCP server startup',
      mcp.ok,
      mcp.detail,
      'error',
      'Run `scopekeep --help` and `node index.js` from the package, then fix Node/native SQLite errors shown on stderr.'
    );

    const captureEnabled = isEnvEnabled('SCOPEKEEP_CAPTURE_ENABLED');
    check(
      'Transcript capture',
      !captureEnabled,
      captureEnabled ? 'explicitly enabled' : 'off by default',
      'warning'
    );

    return {
      failures,
      warnings,
      sqlite_driver: activeDriver,
      vector_backend: activeVecBackend,
      report
    };
  } catch (err) {
    report.push({
      label: 'Doctor',
      state: 'FAIL',
      detail: formatCliDatabaseError(err),
      fix: 'Re-run with SCOPEKEEP_DEBUG=1 for details, then fix the reported database or environment error.'
    });
    return { failures: failures + 1, warnings, report };
  } finally {
    if (isDatabaseOpen()) closeDatabase();
    else closeDatabase();
  }
}

export async function runDoctor(argv = process.argv.slice(3)) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('Usage: scopekeep doctor [--json]');
    console.log('');
    console.log('  Check Node/npm/git, data-dir access, native SQLite, editor configs,');
    console.log('  hooks, and MCP server startup. Exit 1 if any blocking check fails.');
    console.log('');
    console.log('  --json    Print the report as JSON');
    console.log('');
    console.log('Examples:');
    console.log('  scopekeep doctor');
    console.log('  scopekeep doctor --json');
    return { failures: 0, warnings: 0, report: [] };
  }

  const json = argv.includes('--json');
  const result = await collectDoctorReport();
  if (json) {
    console.log(JSON.stringify({
      ok: result.failures === 0,
      failures: result.failures,
      warnings: result.warnings,
      sqlite_driver: result.sqlite_driver || null,
      vector_backend: result.vector_backend || null,
      checks: result.report
    }, null, 2));
  } else {
    console.log('');
    console.log('ScopeKeep doctor');
    console.log(`${'STATE'.padEnd(4)}  ${'CHECK'.padEnd(20)} DETAIL`);
    for (const item of result.report) {
      console.log(`${item.state.padEnd(4)}  ${item.label.padEnd(20)} ${item.detail}`);
      if (item.fix) console.log(`      fix: ${item.fix}`);
    }
    console.log('');
    console.log(result.failures === 0
      ? `Ready${result.warnings ? ` with ${result.warnings} warning(s)` : ''}.`
      : `${result.failures} blocking check(s) failed.`);
    console.log('');
  }

  if (result.failures > 0) process.exitCode = 1;
  return result;
}

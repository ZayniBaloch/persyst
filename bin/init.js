#!/usr/bin/env node

/**
 * ScopeKeep workspace rules generator and editor configuration builder.
 * 
 * Usage:
 *   npx -y @zainbaluch/scopekeep@3.0.0-alpha.4 init
 *   npx -y @zainbaluch/scopekeep@3.0.0-alpha.4 init --mcp vscode,cursor
 *   npx -y @zainbaluch/scopekeep@3.0.0-alpha.4 init --mcp=vscode,cursor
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
import { discoverRuleFiles } from '../src/rules-importer.js';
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

export const VALID_EDITORS = [
  'vscode', 'vs-code', 'cursor', 'aider', 'claude-code', 'claude-desktop', 'claude',
  'continue', 'gemini-cli', 'gemini', 'antigravity', 'codex', 'windsurf', 'zed', 'cline', 'roo',
  'opencode'
];

const EDITOR_ALIASES = new Map([
  ['vs-code', 'vscode'],
  ['claude', 'claude-desktop'],
  ['gemini', 'gemini-cli']
]);

export function normalizeEditorTargets(editors) {
  const normalized = [];
  for (const editor of editors) {
    const target = EDITOR_ALIASES.get(editor) || editor;
    if (!normalized.includes(target)) normalized.push(target);
  }
  return normalized;
}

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
// CLIENT CONFIG PATHS
// ============================================================

function getVsCodeUserDataDir(home = homedir()) {
  if (process.platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'Code', 'User');
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || join(home, 'AppData', 'Roaming');
    return join(appData, 'Code', 'User');
  }
  return join(home, '.config', 'Code', 'User');
}

export function getCodexConfigPath(home = homedir()) {
  if (process.env.CODEX_HOME) {
    return join(resolve(process.env.CODEX_HOME), 'config.toml');
  }
  return join(home, '.codex', 'config.toml');
}

export function getWindsurfConfigPath(home = homedir()) {
  return join(home, '.codeium', 'windsurf', 'mcp_config.json');
}

export function getGeminiCliConfigPath(home = homedir()) {
  return join(home, '.gemini', 'settings.json');
}

export function getAntigravityConfigPath(home = homedir()) {
  return join(home, '.gemini', 'config', 'mcp_config.json');
}

export function getAntigravityWorkspaceConfigPath(workspaceRoot) {
  return join(workspaceRoot, '.agents', 'mcp_config.json');
}

export function getZedConfigPath(home = homedir()) {
  return join(home, '.config', 'zed', 'settings.json');
}

export function getContinueYamlPath(workspaceRoot) {
  return join(workspaceRoot, '.continue', 'mcpServers', 'scopekeep.yaml');
}

export function getContinueLegacyConfigPath(home = homedir()) {
  return join(home, '.continue', 'config.json');
}

export function getClinePrimaryConfigPath(home = homedir()) {
  if (process.env.CLINE_MCP_SETTINGS_PATH) {
    return resolve(process.env.CLINE_MCP_SETTINGS_PATH);
  }
  return join(home, '.cline', 'data', 'settings', 'cline_mcp_settings.json');
}

export function getClineConfigPaths(home = homedir()) {
  const paths = [];
  if (process.env.CLINE_MCP_SETTINGS_PATH) {
    paths.push(resolve(process.env.CLINE_MCP_SETTINGS_PATH));
  }
  paths.push(join(home, '.cline', 'data', 'settings', 'cline_mcp_settings.json'));
  paths.push(join(
    getVsCodeUserDataDir(home),
    'globalStorage',
    'saoudrizwan.claude-dev',
    'settings',
    'cline_mcp_settings.json'
  ));
  return [...new Set(paths)];
}

export function getRooConfigPaths(home = homedir()) {
  const paths = [];
  if (process.env.ROO_MCP_SETTINGS_PATH) {
    paths.push(resolve(process.env.ROO_MCP_SETTINGS_PATH));
  }
  paths.push(join(
    getVsCodeUserDataDir(home),
    'globalStorage',
    'rooveterinaryinc.roo-cline',
    'settings',
    'mcp_settings.json'
  ));
  return [...new Set(paths)];
}

export function getCopilotUserConfigPath(home = homedir()) {
  const base = process.env.COPILOT_HOME ? resolve(process.env.COPILOT_HOME) : join(home, '.copilot');
  return join(base, 'mcp-config.json');
}

export function getOpenCodeConfigPath(workspaceRoot) {
  return join(workspaceRoot, 'opencode.json');
}

// ============================================================
// JSONC / TOML / YAML HELPERS
// ============================================================

export function hasJsonComments(text) {
  let inString = false;
  let escape = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) return true;
  }
  return false;
}

export function stripJsonComments(text) {
  let out = '';
  let inString = false;
  let escape = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      out += '  ';
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        out += text[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < text.length) {
        out += '  ';
        i += 2;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function stripTrailingCommas(text) {
  let out = '';
  let inString = false;
  let escape = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j += 1;
      if (text[j] === '}' || text[j] === ']') continue;
    }
    out += ch;
  }
  return out;
}

export function parseJsonc(text) {
  return JSON.parse(stripTrailingCommas(stripJsonComments(text)));
}

// Minimal JSONC scanner used to edit settings files (e.g. Zed) without
// discarding user comments or formatting.
function skipJsoncTrivia(text, index) {
  let i = index;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    if (ch === '/' && text[i + 1] === '/') {
      i += 2;
      while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i += 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      return end === -1 ? text.length : skipJsoncTrivia(text, end + 2);
    }
    break;
  }
  return i;
}

function scanJsoncString(text, index) {
  let i = index + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') { i += 2; continue; }
    if (ch === '"') return i + 1;
    i += 1;
  }
  throw new Error('unterminated string');
}

function scanJsoncValue(text, index) {
  const start = skipJsoncTrivia(text, index);
  const ch = text[start];
  if (ch === '{' || ch === '[') {
    const open = ch;
    const close = ch === '{' ? '}' : ']';
    let depth = 0;
    let i = start;
    while (i < text.length) {
      const c = text[i];
      if (c === '"') { i = scanJsoncString(text, i); continue; }
      if (c === '/' && text[i + 1] === '/') {
        i += 2;
        while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i += 1;
        continue;
      }
      if (c === '/' && text[i + 1] === '*') {
        const end = text.indexOf('*/', i + 2);
        i = end === -1 ? text.length : end + 2;
        continue;
      }
      if (c === open) depth += 1;
      else if (c === close) {
        depth -= 1;
        if (depth === 0) return i + 1;
      }
      i += 1;
    }
    throw new Error('unterminated JSONC collection');
  }
  if (ch === '"') return scanJsoncString(text, start);
  let i = start;
  while (i < text.length) {
    const c = text[i];
    if (c === ',' || c === '}' || c === ']' || /\s/.test(c)) break;
    if (c === '/') break;
    i += 1;
  }
  return i;
}

function parseJsoncObjectMembers(text, openIndex) {
  if (text[openIndex] !== '{') throw new Error('expected JSON object');
  const members = [];
  let i = skipJsoncTrivia(text, openIndex + 1);
  while (i < text.length && text[i] !== '}') {
    if (text[i] !== '"') throw new Error(`expected property name at offset ${i}`);
    const keyEnd = scanJsoncString(text, i);
    const key = JSON.parse(text.slice(i, keyEnd));
    i = skipJsoncTrivia(text, keyEnd);
    if (text[i] !== ':') throw new Error(`expected ":" at offset ${i}`);
    const valueStart = skipJsoncTrivia(text, i + 1);
    const valueEnd = scanJsoncValue(text, valueStart);
    i = skipJsoncTrivia(text, valueEnd);
    let commaIndex = -1;
    if (text[i] === ',') {
      commaIndex = i;
      i = skipJsoncTrivia(text, i + 1);
    } else if (text[i] !== '}') {
      throw new Error(`expected "," or "}" at offset ${i}`);
    }
    members.push({ key, keyStart: i, valueStart, valueEnd, commaIndex });
  }
  if (text[i] !== '}') throw new Error('unterminated JSON object');
  return { openIndex, closeIndex: i, members };
}

function lineIndentAt(text, index) {
  const lineStart = text.lastIndexOf('\n', Math.max(0, index - 1)) + 1;
  const match = /^[ \t]*/.exec(text.slice(lineStart, index));
  return match ? match[0] : '';
}

function indentJsonValue(value, baseIndent) {
  const raw = JSON.stringify(value, null, 2);
  const lines = raw.split('\n');
  return lines.map((line, i) => (i === 0 ? line : `${baseIndent}${line}`)).join('\n');
}

function insertJsoncObjectProperty(text, objectRange, key, value) {
  const { closeIndex, members } = objectRange;
  const keyIndent = members.length > 0
    ? lineIndentAt(text, members[members.length - 1].valueStart)
    : `${lineIndentAt(text, objectRange.openIndex)}  `;
  const hadTrailingComma = members.length > 0 && members[members.length - 1].commaIndex !== -1;
  const valueText = indentJsonValue(value, `${keyIndent}  `);
  const insertText = `${hadTrailingComma ? '' : ','}\n${keyIndent}${JSON.stringify(key)}: ${valueText}`;
  return text.slice(0, closeIndex) + insertText + '\n' + lineIndentAt(text, closeIndex) + text.slice(closeIndex);
}

export function mergeJsoncProperty(text, topKey, itemKey, itemValue) {
  // Validate/parse first so invalid JSONC is never modified.
  parseJsonc(text);
  const root = parseJsoncObjectMembers(text, skipJsoncTrivia(text, 0));
  const topMember = root.members.find(m => m.key === topKey);
  if (!topMember) {
    const value = { [itemKey]: itemValue };
    return insertJsoncObjectProperty(text, root, topKey, value);
  }
  if (text[topMember.valueStart] !== '{') {
    throw new Error(`"${topKey}" must be an object`);
  }
  const nested = parseJsoncObjectMembers(text, topMember.valueStart);
  const itemMember = nested.members.find(m => m.key === itemKey);
  if (itemMember) {
    const baseIndent = lineIndentAt(text, itemMember.valueStart);
    const replacement = indentJsonValue(itemValue, `${baseIndent}  `);
    return text.slice(0, itemMember.valueStart) + replacement + text.slice(itemMember.valueEnd);
  }
  return insertJsoncObjectProperty(text, nested, itemKey, itemValue);
}

export function validateToml(text) {
  let buffer = '';
  let i = 0;
  let line = 1;
  let state = 'normal';
  let squareDepth = 0;
  let braceDepth = 0;

  const validateStatement = () => {
    const statement = buffer.trim();
    buffer = '';
    if (!statement) return null;
    if (statement.startsWith('[')) {
      if (statement.startsWith('[[')) {
        if (!statement.endsWith(']]')) return `line ${line}: unclosed array table header`;
        if (!statement.slice(2, -2).trim()) return `line ${line}: empty table header`;
      } else {
        if (!statement.endsWith(']')) return `line ${line}: unclosed table header`;
        if (!statement.slice(1, -1).trim()) return `line ${line}: empty table header`;
      }
      return null;
    }
    let eq = -1;
    let quote = null;
    let escaped = false;
    for (let j = 0; j < statement.length; j++) {
      const ch = statement[j];
      if (quote) {
        if (quote === '"') {
          if (escaped) escaped = false;
          else if (ch === '\\') escaped = true;
          else if (ch === '"') quote = null;
        } else if (ch === "'") {
          quote = null;
        }
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '=') { eq = j; break; }
    }
    if (eq <= 0) return `line ${line}: expected key = value`;
    const key = statement.slice(0, eq).trim();
    const value = statement.slice(eq + 1).trim();
    if (!key) return `line ${line}: missing key before =`;
    if (!value) return `line ${line}: missing value after =`;
    return null;
  };

  while (i < text.length) {
    const ch = text[i];
    if (state === 'ml-basic' || state === 'ml-literal') {
      const delimiter = state === 'ml-basic' ? '"""' : "'''";
      if (state === 'ml-basic' && ch === '\\') {
        buffer += ch;
        i += 1;
        if (i < text.length) {
          if (text[i] === '\n') line += 1;
          buffer += text[i];
          i += 1;
        }
        continue;
      }
      if (text.startsWith(delimiter, i)) {
        buffer += delimiter;
        i += 3;
        state = 'normal';
        continue;
      }
      if (ch === '\n') line += 1;
      buffer += ch;
      i += 1;
      continue;
    }
    if (state === 'basic' || state === 'literal') {
      const quote = state === 'basic' ? '"' : "'";
      if (state === 'basic' && ch === '\\') {
        buffer += ch;
        i += 1;
        if (i < text.length) {
          buffer += text[i];
          i += 1;
        }
        continue;
      }
      if (ch === quote) {
        state = 'normal';
        buffer += ch;
        i += 1;
        continue;
      }
      if (ch === '\n') return { valid: false, error: `line ${line}: unterminated string` };
      buffer += ch;
      i += 1;
      continue;
    }
    if (ch === '\r') { i += 1; continue; }
    if (ch === '\n') {
      if (squareDepth > 0 || braceDepth > 0) {
        buffer += '\n';
        i += 1;
        line += 1;
        continue;
      }
      const error = validateStatement();
      if (error) return { valid: false, error };
      i += 1;
      line += 1;
      continue;
    }
    if (ch === '#') {
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const triple = ch + ch + ch;
      if (text.startsWith(triple, i)) {
        buffer += triple;
        i += 3;
        state = ch === '"' ? 'ml-basic' : 'ml-literal';
        continue;
      }
      buffer += ch;
      i += 1;
      state = ch === '"' ? 'basic' : 'literal';
      continue;
    }
    if (ch === '[') {
      squareDepth += 1;
      buffer += ch;
      i += 1;
      continue;
    }
    if (ch === ']') {
      squareDepth -= 1;
      if (squareDepth < 0) return { valid: false, error: `line ${line}: unexpected ]` };
      buffer += ch;
      i += 1;
      continue;
    }
    if (ch === '{') {
      braceDepth += 1;
      buffer += ch;
      i += 1;
      continue;
    }
    if (ch === '}') {
      braceDepth -= 1;
      if (braceDepth < 0) return { valid: false, error: `line ${line}: unexpected }` };
      buffer += ch;
      i += 1;
      continue;
    }
    buffer += ch;
    i += 1;
  }
  if (state === 'basic' || state === 'literal') return { valid: false, error: `line ${line}: unterminated string` };
  if (state === 'ml-basic' || state === 'ml-literal') return { valid: false, error: `line ${line}: unterminated multiline string` };
  if (squareDepth !== 0 || braceDepth !== 0) return { valid: false, error: `line ${line}: unclosed array or inline table` };
  if (buffer.trim()) {
    const error = validateStatement();
    if (error) return { valid: false, error };
  }
  return { valid: true };
}

function tomlString(value) {
  return JSON.stringify(String(value));
}

function extractTomlValue(block, key) {
  const match = new RegExp(`^\\s*${key}\\s*=\\s*`, 'm').exec(block);
  if (!match) return null;
  let i = match.index + match[0].length;
  const start = i;
  let quote = null;
  let escaped = false;
  let square = 0;
  let brace = 0;
  for (; i < block.length; i++) {
    const ch = block[i];
    if (quote) {
      if (quote === '"') {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') quote = null;
      } else if (ch === "'") {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '[') square += 1;
    else if (ch === ']') square -= 1;
    else if (ch === '{') brace += 1;
    else if (ch === '}') brace -= 1;
    else if (ch === '#' && square === 0 && brace === 0) break;
    else if (ch === '\n' && square <= 0 && brace <= 0) break;
  }
  const raw = block.slice(start, i).trim();
  return raw || null;
}

function parseTomlScalar(raw) {
  if (raw == null) return undefined;
  const value = raw.trim();
  if (value.startsWith('"')) {
    try { return JSON.parse(value); } catch (_) { return value.slice(1, -1); }
  }
  if (value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'");
  }
  return value;
}

function parseTomlArray(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map(String);
  } catch (_) {}
  const values = [];
  const re = /"((?:\\.|[^"])*)"|'([^']*)'/g;
  let match;
  while ((match = re.exec(raw))) {
    if (match[1] !== undefined) {
      try { values.push(JSON.parse(`"${match[1]}"`)); } catch (_) { values.push(match[1]); }
    } else {
      values.push(match[2]);
    }
  }
  return values;
}

function parseTomlInlineTable(raw) {
  const env = {};
  if (!raw) return env;
  const body = raw.trim().replace(/^\{/, '').replace(/\}\s*$/, '');
  const re = /(?:^|,)\s*(?:"((?:\\.|[^"])*)"|'([^']*)'|([A-Za-z0-9_-]+))\s*=\s*(?:"((?:\\.|[^"])*)"|'([^']*)'|([A-Za-z0-9_.+-]+))/g;
  let match;
  while ((match = re.exec(body))) {
    const key = match[1] !== undefined
      ? parseTomlScalar(`"${match[1]}"`)
      : (match[2] !== undefined ? match[2] : match[3]);
    const value = match[4] !== undefined
      ? parseTomlScalar(`"${match[4]}"`)
      : (match[5] !== undefined ? match[5] : match[6]);
    if (key !== undefined) env[key] = value;
  }
  return env;
}

export function parseCodexServerSection(content) {
  const headerRe = /^[ \t]*\[[ \t]*mcp_servers[ \t]*\.[ \t]*(?:"scopekeep"|'scopekeep'|scopekeep)[ \t]*\][ \t]*(?:#.*)?\r?$/m;
  const match = headerRe.exec(content);
  if (!match) return { found: false };
  const start = match.index + match[0].length;
  const rest = content.slice(start);
  const nextHeader = /^[ \t]*\[/m.exec(rest);
  const block = nextHeader ? rest.slice(0, nextHeader.index) : rest;
  const command = parseTomlScalar(extractTomlValue(block, 'command'));
  const args = parseTomlArray(extractTomlValue(block, 'args'));
  const env = parseTomlInlineTable(extractTomlValue(block, 'env'));
  return { found: true, command, args, env };
}

function buildCodexServerBlock(serverConfig) {
  const envParts = Object.entries(serverConfig.env || {})
    .map(([key, value]) => `${tomlString(key)} = ${tomlString(value)}`);
  return [
    '[mcp_servers.scopekeep]',
    `command = ${tomlString(serverConfig.command)}`,
    `args = [${(serverConfig.args || []).map(tomlString).join(', ')}]`,
    `env = { ${envParts.join(', ')} }`,
    ''
  ].join('\n');
}

function upsertCodexServerBlock(content, block) {
  const headerRe = /^[ \t]*\[[ \t]*mcp_servers[ \t]*\.[ \t]*(?:"scopekeep"|'scopekeep'|scopekeep)[ \t]*\][ \t]*(?:#.*)?\r?$/m;
  const match = headerRe.exec(content);
  if (!match) {
    let next = content;
    if (next && !next.endsWith('\n')) next += '\n';
    if (next.trim()) next += '\n';
    return next + block;
  }
  const before = content.slice(0, match.index);
  const afterStart = match.index + match[0].length;
  const rest = content.slice(afterStart);
  const nextHeader = /^[ \t]*\[/m.exec(rest);
  const oldSection = nextHeader ? rest.slice(0, nextHeader.index) : rest;
  const after = nextHeader ? rest.slice(nextHeader.index) : '';

  // Preserve trailing blank/comment lines that sit between the old block and
  // the next TOML table (they often document the following table).
  const lines = oldSection.split('\n');
  let tailStart = lines.length;
  while (tailStart > 0) {
    const line = lines[tailStart - 1];
    if (/^\s*$/.test(line) || /^\s*#/.test(line)) tailStart -= 1;
    else break;
  }
  const tail = tailStart < lines.length ? lines.slice(tailStart).join('\n') : '';

  let next = before.replace(/\n*$/, '\n') + block;
  if (tail.trim()) next += '\n' + tail.replace(/^\n*/, '').replace(/\n*$/, '\n');
  if (after) {
    if (!next.endsWith('\n')) next += '\n';
    next += '\n' + after.replace(/^\n*/, '');
  } else if (tail && !next.endsWith('\n')) {
    next += '\n';
  }
  return next;
}

export function validateYaml(text) {
  let flowStack = [];
  let lineNo = 0;
  for (const rawLine of String(text).split(/\r?\n/)) {
    lineNo += 1;
    if (/^[ ]*\t/.test(rawLine)) {
      return { valid: false, error: `line ${lineNo}: tabs are not allowed for YAML indentation` };
    }
    let quote = null;
    let escaped = false;
    for (let i = 0; i < rawLine.length; i++) {
      const ch = rawLine[i];
      if (quote) {
        if (quote === '"') {
          if (escaped) escaped = false;
          else if (ch === '\\') escaped = true;
          else if (ch === '"') quote = null;
        } else if (ch === "'") {
          if (rawLine[i + 1] === "'") i += 1;
          else quote = null;
        }
        continue;
      }
      if (ch === '#' && (i === 0 || /\s/.test(rawLine[i - 1]))) break;
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '[' || ch === '{') flowStack.push(ch === '[' ? ']' : '}');
      else if (ch === ']' || ch === '}') {
        if (flowStack.pop() !== ch) return { valid: false, error: `line ${lineNo}: unmatched ${ch}` };
      }
    }
    if (quote) return { valid: false, error: `line ${lineNo}: unterminated quoted scalar` };
  }
  if (flowStack.length > 0) return { valid: false, error: `unclosed flow collection (expected ${flowStack.pop()})` };
  return { valid: true };
}

function buildContinueYaml(serverConfig) {
  const lines = [
    'name: ScopeKeep',
    'version: 0.0.1',
    'schema: v1',
    'mcpServers:',
    '  - name: scopekeep',
    `    command: ${JSON.stringify(String(serverConfig.command))}`,
    '    args:'
  ];
  for (const arg of serverConfig.args || []) {
    lines.push(`      - ${JSON.stringify(String(arg))}`);
  }
  lines.push('    env:');
  for (const [key, value] of Object.entries(serverConfig.env || {})) {
    lines.push(`      ${key}: ${JSON.stringify(String(value))}`);
  }
  lines.push('');
  return lines.join('\n');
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

Supported editors include \`vscode\`, \`cursor\`, \`claude-code\`, \`claude-desktop\`, \`codex\`, \`windsurf\`, \`gemini-cli\`, \`antigravity\`, \`zed\`, \`continue\`, \`cline\`, \`roo\`, \`aider\`, and \`opencode\`.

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

function detectEditors(workspaceRoot = process.cwd()) {
  const editors = [];
  const home = homedir();

  // Visual Studio Code / Copilot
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
  } catch (_) {
    if (existsSync(join(home, '.aider.conf.yml'))) editors.push('aider');
  }

  // Claude Code
  const claudeDir = join(home, '.claude');
  if (existsSync(claudeDir) || existsSync(join(home, '.claude.json')) || existsSync('/Applications/Claude Code.app')) {
    editors.push('claude-code');
  }

  // Claude Desktop App
  const claudeDesktopPath = getClaudeDesktopConfigPath(home);
  if (existsSync(dirname(claudeDesktopPath)) || existsSync('/Applications/Claude.app') || existsSync('/usr/lib/claude-desktop')) {
    editors.push('claude-desktop');
  }

  // Continue.dev
  if (existsSync(join(home, '.continue')) || existsSync(join(workspaceRoot, '.continue'))) {
    editors.push('continue');
  }

  // Gemini CLI
  const geminiDir = join(home, '.gemini');
  if (existsSync(join(geminiDir, 'settings.json')) || (existsSync(geminiDir) && !existsSync(join(geminiDir, 'config')))) {
    editors.push('gemini-cli');
  }

  // Google Antigravity
  if (existsSync(join(geminiDir, 'config')) || existsSync(join(workspaceRoot, '.agents', 'mcp_config.json'))) {
    editors.push('antigravity');
  }

  // Codex CLI
  if (existsSync(join(home, '.codex')) || existsSync(resolve(getCodexConfigPath(home), '..'))) {
    editors.push('codex');
  }

  // Windsurf / Devin Local
  if (
    existsSync(join(home, '.codeium', 'windsurf')) ||
    existsSync(join(home, '.config', 'devin')) ||
    existsSync(join(workspaceRoot, '.devin'))
  ) {
    editors.push('windsurf');
  }

  // Zed
  if (existsSync(join(home, '.config', 'zed')) || existsSync(join(home, 'Library', 'Application Support', 'Zed'))) {
    editors.push('zed');
  }

  // Cline
  if (getClineConfigPaths(home).some(path => existsSync(path)) || existsSync(join(home, '.cline'))) {
    editors.push('cline');
  }

  // Roo Code
  if (getRooConfigPaths(home).some(path => existsSync(path))) {
    editors.push('roo');
  }

  // OpenCode
  if (
    existsSync(getOpenCodeConfigPath(workspaceRoot)) ||
    existsSync(join(home, '.config', 'opencode'))
  ) {
    editors.push('opencode');
  } else {
    try {
      execSync('opencode --version', { stdio: 'ignore' });
      editors.push('opencode');
    } catch (_) {}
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
  const nativeMcp = join(workspaceRoot, '.mcp.json');
  const legacyMcp = join(workspaceRoot, '.vscode', 'mcp.json');
  try {
    const nativeConfig = readJsonObject(nativeMcp, '.mcp.json');
    const legacyConfig = readJsonObject(legacyMcp, '.vscode/mcp.json');
    if (nativeConfig.mcpServers !== undefined && (typeof nativeConfig.mcpServers !== 'object' || nativeConfig.mcpServers === null || Array.isArray(nativeConfig.mcpServers))) {
      throw new Error('existing .mcp.json "mcpServers" must be an object');
    }
    if (legacyConfig.servers !== undefined && (typeof legacyConfig.servers !== 'object' || legacyConfig.servers === null || Array.isArray(legacyConfig.servers))) {
      throw new Error('existing .vscode/mcp.json "servers" must be an object');
    }
    const serverConfig = getServerConfig(projectName, workspaceRoot, true);
    nativeConfig.mcpServers = nativeConfig.mcpServers || {};
    nativeConfig.mcpServers.scopekeep = serverConfig;
    legacyConfig.servers = legacyConfig.servers || {};
    legacyConfig.servers.scopekeep = serverConfig;
    writeFileWithBackup(nativeMcp, JSON.stringify(nativeConfig, null, 2) + '\n', 'utf8');
    writeFileWithBackup(legacyMcp, JSON.stringify(legacyConfig, null, 2) + '\n', 'utf8');
    console.log('     [OK] VS Code MCP config written to .mcp.json (native Copilot format)');
    console.log('     [OK] VS Code legacy MCP config written to .vscode/mcp.json');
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

function writeJsonServerFile({
  configPath,
  containerKey,
  displayName,
  relativeLabel,
  serverConfig,
  mode,
  note,
  skipLabel
}) {
  try {
    const config = readJsonObject(configPath, skipLabel || relativeLabel || configPath);
    const container = config[containerKey];
    if (container !== undefined && (typeof container !== 'object' || container === null || Array.isArray(container))) {
      throw new Error(`existing "${containerKey}" must be an object`);
    }
    config[containerKey] = container || {};
    config[containerKey].scopekeep = serverConfig;
    const writeOpts = mode ? { encoding: 'utf8', mode } : 'utf8';
    writeFileWithBackup(configPath, JSON.stringify(config, null, 2) + '\n', writeOpts);
    if (mode) { try { chmodSync(configPath, mode); } catch (_) {} }
    console.log(`     [OK] ${displayName} MCP config written to ${relativeLabel || configPath}`);
    if (note) console.log(`     [Note] ${note}`);
    return true;
  } catch (err) {
    console.error(`     [ERROR] Failed to configure ${displayName}: ${err.message}`);
    console.error('     Existing config left unchanged. Fix it and re-run init.');
    return false;
  }
}

export function writeCursorConfig(projectName, workspaceRoot) {
  const cursorMcp = join(homedir(), '.cursor', 'mcp.json');
  return writeJsonServerFile({
    configPath: cursorMcp,
    containerKey: 'mcpServers',
    displayName: 'Cursor',
    relativeLabel: '~/.cursor/mcp.json',
    serverConfig: getServerConfig(projectName, workspaceRoot),
    note: 'In Cursor CLI run `cursor-agent mcp enable scopekeep`. In the Cursor app, enable it under MCP settings.'
  });
}

export function writeAiderConfig(projectName, workspaceRoot) {
  const aiderYml = join(homedir(), '.aider.conf.yml');
  try {
    let content = '';
    if (existsSync(aiderYml)) {
      content = readFileSync(aiderYml, 'utf8');
      if (content.trim()) {
        const validation = validateYaml(content);
        if (!validation.valid) {
          throw new Error(`existing ~/.aider.conf.yml is invalid YAML (${validation.error})`);
        }
      }
    }
    if (!content.includes('name: scopekeep')) {
      const serverCfg = getServerConfig(projectName, workspaceRoot);
      const argsYaml = JSON.stringify(serverCfg.args);
      content += `\n# ScopeKeep MCP integration\nmcp:\n  - name: scopekeep\n    cmd: ${JSON.stringify(serverCfg.command)}\n    args: ${argsYaml}\n    env:\n      SCOPEKEEP_PROJECT: ${JSON.stringify(projectName)}\n      SCOPEKEEP_WORKSPACE_ROOT: ${JSON.stringify(workspaceRoot.replace(/\\/g, '/'))}\n`;
      writeFileWithBackup(aiderYml, content, 'utf8');
      console.log('     [OK] Aider MCP config appended to ~/.aider.conf.yml');
      console.log('     [Note] Restart Aider and confirm the scopekeep MCP server is connected.');
    } else {
      console.log('     [SKIP] Aider already has ScopeKeep configured.');
    }
    return true;
  } catch (err) {
    console.error(`     [ERROR] Failed to configure Aider: ${err.message}`);
    console.error('     Existing config left unchanged. Fix it and re-run init.');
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
    if (typeof config.mcpServers !== 'object' || Array.isArray(config.mcpServers)) {
      throw new Error('existing "mcpServers" must be an object');
    }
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

export function writeClaudeCodeConfig(projectName, workspaceRoot) {
  const claudeJson = join(homedir(), '.claude.json');
  return writeJsonServerFile({
    configPath: claudeJson,
    containerKey: 'mcpServers',
    displayName: 'Claude Code',
    relativeLabel: '~/.claude.json',
    serverConfig: getServerConfig(projectName, workspaceRoot),
    note: 'Restart Claude Code and approve the scopekeep MCP server if prompted.'
  });
}

export function writeContinueConfig(projectName, workspaceRoot) {
  const yamlPath = getContinueYamlPath(workspaceRoot);
  const legacyPath = getContinueLegacyConfigPath();
  const serverConfig = getServerConfig(projectName, workspaceRoot);

  let legacyConfig = null;
  try {
    if (existsSync(legacyPath)) {
      legacyConfig = readJsonObject(legacyPath, '~/.continue/config.json');
      if (legacyConfig.mcpServers !== undefined && !Array.isArray(legacyConfig.mcpServers)) {
        throw new Error('existing "mcpServers" must be an array');
      }
      legacyConfig.mcpServers = Array.isArray(legacyConfig.mcpServers) ? legacyConfig.mcpServers : [];
    }
    if (existsSync(yamlPath)) {
      const existingYaml = readFileSync(yamlPath, 'utf8');
      if (existingYaml.trim()) {
        const validation = validateYaml(existingYaml);
        if (!validation.valid) {
          throw new Error(`existing ${yamlPath} is invalid YAML (${validation.error})`);
        }
      }
    }
  } catch (err) {
    console.error(`     [ERROR] Failed to configure Continue.dev: ${err.message}`);
    console.error('     Existing config left unchanged. Fix it and re-run init.');
    return false;
  }

  try {
    const nextYaml = buildContinueYaml(serverConfig);
    writeFileWithBackup(yamlPath, nextYaml, 'utf8');
    console.log(`     [OK] Continue.dev MCP config written to ${yamlPath}`);
    if (legacyConfig) {
      legacyConfig.mcpServers = legacyConfig.mcpServers.filter(s => s?.name !== 'scopekeep');
      legacyConfig.mcpServers.push({ name: 'scopekeep', ...serverConfig });
      writeFileWithBackup(legacyPath, JSON.stringify(legacyConfig, null, 2) + '\n', 'utf8');
      console.log('     [OK] Continue.dev legacy MCP config updated in ~/.continue/config.json');
    }
    console.log('     [Note] In Continue Agent mode, approve scopekeep under MCP settings if prompted.');
    return true;
  } catch (err) {
    console.error(`     [ERROR] Failed to configure Continue.dev: ${err.message}`);
    console.error('     Existing config left unchanged. Fix it and re-run init.');
    return false;
  }
}

export function writeGeminiCliConfig(projectName, workspaceRoot) {
  return writeJsonServerFile({
    configPath: getGeminiCliConfigPath(),
    containerKey: 'mcpServers',
    displayName: 'Gemini CLI',
    relativeLabel: '~/.gemini/settings.json',
    serverConfig: getServerConfig(projectName, workspaceRoot, false),
    note: 'In Gemini CLI, run `/mcp` to confirm the scopekeep server (or set `trust: true` for its tools).'
  });
}

// Backwards-compatible export name for callers of the previous Gemini writer.
export function writeGeminiConfig(projectName, workspaceRoot) {
  return writeGeminiCliConfig(projectName, workspaceRoot);
}

export function writeAntigravityConfig(projectName, workspaceRoot) {
  return writeJsonServerFile({
    configPath: getAntigravityConfigPath(),
    containerKey: 'mcpServers',
    displayName: 'Antigravity',
    relativeLabel: '~/.gemini/config/mcp_config.json',
    serverConfig: getServerConfig(projectName, workspaceRoot),
    note: 'If Antigravity is in Restricted Mode, trust this workspace or allow MCP servers before starting scopekeep.'
  });
}

export function writeWindsurfConfig(projectName, workspaceRoot) {
  return writeJsonServerFile({
    configPath: getWindsurfConfigPath(),
    containerKey: 'mcpServers',
    displayName: 'Windsurf',
    relativeLabel: '~/.codeium/windsurf/mcp_config.json',
    serverConfig: getServerConfig(projectName, workspaceRoot),
    note: 'In Windsurf, open Cascade MCP settings and refresh/enable scopekeep if prompted.'
  });
}

export function writeCodexConfig(projectName, workspaceRoot) {
  const configPath = getCodexConfigPath();
  try {
    const existing = existsSync(configPath) ? readFileSync(configPath, 'utf8') : '';
    if (existing.trim()) {
      const validation = validateToml(existing);
      if (!validation.valid) {
        throw new Error(`existing ~/.codex/config.toml is invalid TOML (${validation.error})`);
      }
    }
    const serverConfig = getServerConfig(projectName, workspaceRoot);
    const block = buildCodexServerBlock(serverConfig);
    const next = upsertCodexServerBlock(existing, block);
    const validation = validateToml(next);
    if (!validation.valid) {
      throw new Error(`generated ~/.codex/config.toml would be invalid TOML (${validation.error})`);
    }
    writeFileWithBackup(configPath, next, 'utf8');
    console.log('     [OK] Codex CLI MCP config written to ~/.codex/config.toml');
    console.log('     [Note] Restart Codex and mark this project as trusted when prompted.');
    return true;
  } catch (err) {
    console.error(`     [ERROR] Failed to configure Codex CLI: ${err.message}`);
    console.error('     Existing config left unchanged. Fix it and re-run init.');
    return false;
  }
}

export function writeZedConfig(projectName, workspaceRoot) {
  const configPath = getZedConfigPath();
  try {
    const serverConfig = getServerConfig(projectName, workspaceRoot);
    const existing = existsSync(configPath) ? readFileSync(configPath, 'utf8') : '';
    let next;
    if (!existing.trim()) {
      next = JSON.stringify({ context_servers: { scopekeep: serverConfig } }, null, 2) + '\n';
    } else if (hasJsonComments(existing)) {
      next = mergeJsoncProperty(existing, 'context_servers', 'scopekeep', serverConfig);
      if (!next.endsWith('\n')) next += '\n';
    } else {
      let config;
      try {
        config = JSON.parse(existing);
      } catch (jsonErr) {
        try {
          config = parseJsonc(existing);
        } catch (jsoncErr) {
          throw new Error(`existing ~/.config/zed/settings.json is invalid JSON (${jsoncErr.message})`);
        }
      }
      if (!config || typeof config !== 'object' || Array.isArray(config)) {
        throw new Error('existing ~/.config/zed/settings.json must contain a JSON object');
      }
      if (config.context_servers !== undefined && (typeof config.context_servers !== 'object' || config.context_servers === null || Array.isArray(config.context_servers))) {
        throw new Error('existing "context_servers" must be an object');
      }
      config.context_servers = config.context_servers || {};
      config.context_servers.scopekeep = serverConfig;
      next = JSON.stringify(config, null, 2) + '\n';
    }
    writeFileWithBackup(configPath, next, 'utf8');
    console.log('     [OK] Zed MCP config written to ~/.config/zed/settings.json');
    console.log('     [Note] In Zed open Settings → AI → MCP Servers and confirm scopekeep is active.');
    return true;
  } catch (err) {
    console.error(`     [ERROR] Failed to configure Zed: ${err.message}`);
    console.error('     Existing config left unchanged. Fix it and re-run init.');
    return false;
  }
}

export function resolveClineConfigPath(home = homedir()) {
  if (process.env.CLINE_MCP_SETTINGS_PATH) return resolve(process.env.CLINE_MCP_SETTINGS_PATH);
  const existing = getClineConfigPaths(home).find(path => existsSync(path));
  if (existing) return existing;
  const clineDefault = join(home, '.cline', 'data', 'settings', 'cline_mcp_settings.json');
  if (existsSync(join(home, '.cline'))) return clineDefault;
  const vscodeGlobal = join(getVsCodeUserDataDir(home), 'globalStorage', 'saoudrizwan.claude-dev');
  if (existsSync(vscodeGlobal)) return join(vscodeGlobal, 'settings', 'cline_mcp_settings.json');
  return clineDefault;
}

export function writeClineConfig(projectName, workspaceRoot) {
  const configPath = resolveClineConfigPath();
  return writeJsonServerFile({
    configPath,
    containerKey: 'mcpServers',
    displayName: 'Cline',
    relativeLabel: configPath,
    serverConfig: getServerConfig(projectName, workspaceRoot),
    note: 'Reload VS Code, start a new Cline task, and approve the scopekeep MCP server if prompted.'
  });
}

export function resolveRooConfigPath(home = homedir()) {
  if (process.env.ROO_MCP_SETTINGS_PATH) return resolve(process.env.ROO_MCP_SETTINGS_PATH);
  const existing = getRooConfigPaths(home).find(path => existsSync(path));
  if (existing) return existing;
  return join(
    getVsCodeUserDataDir(home),
    'globalStorage',
    'rooveterinaryinc.roo-cline',
    'settings',
    'mcp_settings.json'
  );
}

export function writeRooConfig(projectName, workspaceRoot) {
  const configPath = resolveRooConfigPath();
  return writeJsonServerFile({
    configPath,
    containerKey: 'mcpServers',
    displayName: 'Roo Code',
    relativeLabel: configPath,
    serverConfig: getServerConfig(projectName, workspaceRoot),
    note: 'Reload VS Code, start a new Roo Code task, and approve the scopekeep MCP server if prompted.'
  });
}

export function writeOpenCodeConfig(projectName, workspaceRoot) {
  const configPath = getOpenCodeConfigPath(workspaceRoot);
  try {
    const config = readJsonObject(configPath, 'opencode.json');
    const container = config.mcp;
    if (container !== undefined && (typeof container !== 'object' || container === null || Array.isArray(container))) {
      throw new Error('existing "mcp" must be an object');
    }
    if (!config.$schema) {
      config.$schema = 'https://opencode.ai/config.json';
    }
    const baseServer = getServerConfig(projectName, workspaceRoot);
    config.mcp = container || {};
    config.mcp.scopekeep = {
      type: 'local',
      command: [baseServer.command, ...(baseServer.args || [])],
      environment: baseServer.env
    };
    writeFileWithBackup(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    console.log('     [OK] OpenCode MCP config written to opencode.json');
    console.log('     [Note] Run `opencode mcp list` in this repository to confirm scopekeep is connected.');
    return true;
  } catch (err) {
    console.error(`     [ERROR] Failed to configure OpenCode: ${err.message}`);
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
  console.log('  --mcp=<list>     Clients to configure: vscode, cursor, aider, claude-code,');
  console.log('                   claude-desktop, continue, gemini-cli, antigravity, codex,');
  console.log('                   windsurf, zed, cline, roo, opencode (default: auto-detect;');
  console.log('                   aliases: gemini -> gemini-cli, claude -> claude-desktop)');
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
  const editors = normalizeEditorTargets(options.editors.length > 0 ? options.editors : detectEditors());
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
  if (editors.includes('vscode')) results.push(writeVSCodeConfig(projectName, cwd));
  if (editors.includes('cursor')) results.push(writeCursorConfig(projectName, cwd));
  if (editors.includes('aider')) results.push(writeAiderConfig(projectName, cwd));
  if (editors.includes('claude-code')) results.push(writeClaudeCodeConfig(projectName, cwd));
  if (editors.includes('claude-desktop')) results.push(writeClaudeDesktopConfig(projectName, cwd));
  if (editors.includes('continue')) results.push(writeContinueConfig(projectName, cwd));
  if (editors.includes('gemini-cli')) results.push(writeGeminiCliConfig(projectName, cwd));
  if (editors.includes('antigravity')) results.push(writeAntigravityConfig(projectName, cwd));
  if (editors.includes('codex')) results.push(writeCodexConfig(projectName, cwd));
  if (editors.includes('windsurf')) results.push(writeWindsurfConfig(projectName, cwd));
  if (editors.includes('zed')) results.push(writeZedConfig(projectName, cwd));
  if (editors.includes('cline')) results.push(writeClineConfig(projectName, cwd));
  if (editors.includes('roo')) results.push(writeRooConfig(projectName, cwd));
  if (editors.includes('opencode')) results.push(writeOpenCodeConfig(projectName, cwd));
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
    try {
      const existingRuleFiles = discoverRuleFiles(cwd);
      if (existingRuleFiles.length > 0) {
        console.log(`    4. Existing rule files detected (${existingRuleFiles.length}) — run \`scopekeep import-rules\` to seed memory with code anchors.`);
      }
    } catch (_) {}
  }
  console.log('');

  if (!options.dryRun) {
    const { runDoctor } = await import('./diagnostics.js');
    const doctor = await runDoctor([]);
    if (doctor.failures > 0) {
      failures += doctor.failures;
      process.exitCode = 1;
    } else if (failures === 0) {
      const npmWarn = Array.isArray(doctor.report)
        ? doctor.report.find(r => r.label === 'npm' && r.state === 'WARN')
        : null;
      if (npmWarn) {
        console.log('  Setup succeeded: configs were written and the ScopeKeep MCP server is ready.');
        console.log('  Optional: `npm` was not found on PATH — install npm with Node.js (or add it to PATH) only if you launch via `npx` or install optional packages.');
        console.log('');
      }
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

#!/usr/bin/env node

/**
 * #86: init & doctor coverage for all 12 MCP clients (isolated HOME).
 *
 * Acceptance criteria:
 * - Unit tests verify `init --mcp=<client> --minimal` and `doctor --json`
 *   for all 12 clients in an isolated HOME (TOML preservation for Codex,
 *   YAML generation for Continue).
 * - On a clean machine with no editors installed, `scopekeep doctor`
 *   still reports 0 warnings.
 * - `doctor` flags bare `npx` / `node` in GUI client configs with the exact
 *   fix.
 * - Existing configs are always backed up before modification and never
 *   clobbered on parse error.
 *
 * Notes:
 * - PATH is trimmed to only node/npm/git so `npm`, `git`, `node` doctor
 *   checks pass while host editor binaries are NOT resolvable. This makes
 *   tests deterministic. (`process.execPath` is absolute, so trimming PATH
 *   does not break index.js or the MCP probe.)
 * - Some host environments may still auto-detect editors (e.g. /opt/cursor-
 *   agent, /usr/bin/code). Those show up as detected-but-not-configured
 *   WARN rows, never FAIL. Tests therefore tolerate WARN for non-target
 *   clients, following the existing #77 test pattern.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_JS = join(REPO, 'index.js');
const TEMP_RM_OPTS = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };

const CLIENTS = [
  'vscode', 'cursor', 'claude-code', 'claude-desktop',
  'codex', 'windsurf', 'gemini-cli', 'antigravity', 'continue',
  'zed', 'cline', 'roo', 'aider', 'opencode'
];

const EXPECTED_DOCTOR_LABELS = {
  vscode: 'VS Code MCP',
  cursor: 'Cursor MCP',
  'claude-code': 'Claude Code MCP',
  'claude-desktop': 'Claude Desktop',
  codex: 'Codex MCP',
  windsurf: 'Windsurf MCP',
  'gemini-cli': 'Gemini MCP',
  antigravity: 'Antigravity MCP',
  continue: 'Continue MCP',
  zed: 'Zed MCP',
  cline: 'Cline MCP',
  roo: 'Roo MCP',
  aider: 'Aider MCP',
  opencode: 'OpenCode MCP'
};

function runCli(args, cwd, env = {}) {
  return spawnSync(process.execPath, [INDEX_JS, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 60000,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
      ...env
    }
  });
}

function resolveHostBinary(name) {
  const finder = process.platform === 'win32' ? 'where' : 'which';
  const res = spawnSync(finder, [name], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  if (res.status !== 0) return null;
  const first = String(res.stdout || '').trim().split(/\r?\n/).find(Boolean);
  return first ? first.trim() : null;
}

function isolatedEnv(base) {
  const home = join(base, 'home');
  const ws = join(base, 'ws');
  const fakeBin = join(base, 'bin');
  mkdirSync(home, { recursive: true });
  mkdirSync(ws, { recursive: true });
  mkdirSync(fakeBin, { recursive: true });

  const nodeBinDir = dirname(process.execPath);
  const gitBin = resolveHostBinary('git');
  const npmBin = resolveHostBinary(process.platform === 'win32' ? 'npm.cmd' : 'npm');

  let testPath;
  if (process.platform === 'win32') {
    const dirs = [
      nodeBinDir,
      gitBin ? dirname(gitBin) : null,
      npmBin ? dirname(npmBin) : null,
      join(process.env.SystemRoot || 'C:\\Windows', 'System32')
    ].filter(Boolean);
    testPath = [...new Set(dirs)].join(delimiter);
  } else {
    // Provide only node/npm/git on PATH so doctor's Node/npm/git checks pass
    // while host editor binaries (code, cursor-agent, aider, ...) are hidden.
    const targets = [
      ['node', process.execPath],
      ['npm', existsSync(join(nodeBinDir, 'npm')) ? join(nodeBinDir, 'npm') : npmBin],
      ['git', gitBin || '/usr/bin/git']
    ];
    for (const [name, target] of targets) {
      if (target && existsSync(target)) {
        try { symlinkSync(target, join(fakeBin, name)); } catch (_) {}
      }
    }
    testPath = fakeBin;
  }

  return {
    home, ws,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
      HOME: home,
      USERPROFILE: home,
      APPDATA: join(home, 'AppData', 'Roaming'),
      SCOPEKEEP_DIR: join(home, '.scopekeep'),
      SCOPEKEEP_WORKSPACE_ROOT: ws,
      SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
      PATH: testPath
    }
  };
}

function doctorPayload(env, cwd) {
  const res = runCli(['doctor', '--json'], cwd, env);
  // doctor --json exits 1 when any check FAILs; parse the JSON regardless so
  // callers can assert on failures explicitly.
  assert.ok(res.stdout.trim(), `doctor --json produced no stdout: ${res.stderr}`);
  return JSON.parse(res.stdout);
}

function combinedOutput(res) {
  return `${res.stdout}\n${res.stderr}`;
}

function findCheck(payload, label) {
  const check = payload.checks.find(c => c.label === label);
  assert.ok(check, `expected doctor check label "${label}" in: ${JSON.stringify(payload.checks.map(c => c.label))}`);
  return check;
}

function getConfigPath(client, home, ws) {
  switch (client) {
    case 'vscode': return join(ws, '.vscode', 'mcp.json');
    case 'cursor': return join(home, '.cursor', 'mcp.json');
    case 'claude-code': return join(home, '.claude.json');
    case 'claude-desktop':
      return process.platform === 'darwin'
        ? join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
        : process.platform === 'win32'
          ? join(home, 'AppData', 'Roaming', 'Claude', 'claude_desktop_config.json')
          : join(home, '.config', 'Claude', 'claude_desktop_config.json');
    case 'codex': return join(home, '.codex', 'config.toml');
    case 'windsurf': return join(home, '.codeium', 'windsurf', 'mcp_config.json');
    case 'gemini-cli': return join(home, '.gemini', 'settings.json');
    case 'antigravity': return join(home, '.gemini', 'config', 'mcp_config.json');
    case 'continue': return join(ws, '.continue', 'mcpServers', 'scopekeep.yaml');
    case 'zed': return join(home, '.config', 'zed', 'settings.json');
    case 'cline': return join(home, '.cline', 'data', 'settings', 'cline_mcp_settings.json');
    case 'roo': {
      const codeUserDir = process.platform === 'darwin'
        ? join(home, 'Library', 'Application Support', 'Code', 'User')
        : process.platform === 'win32'
          ? join(home, 'AppData', 'Roaming', 'Code', 'User')
          : join(home, '.config', 'Code', 'User');
      return join(codeUserDir, 'globalStorage', 'rooveterinaryinc.roo-cline', 'settings', 'mcp_settings.json');
    }
    case 'aider': return join(home, '.aider.conf.yml');
    case 'opencode': return join(ws, 'opencode.json');
    default: return null;
  }
}

function assertClientConfigured(doc, client, home, ws) {
  const label = EXPECTED_DOCTOR_LABELS[client];
  const check = findCheck(doc, label);
  assert.equal(check.state, 'PASS',
    `${client} (${label}) expected PASS, got ${check.state}: ${JSON.stringify(check)}`);
  assert.equal(doc.failures, 0,
    `${client} doctor must have 0 failures: ${JSON.stringify(doc.checks.filter(c => c.state === 'FAIL'))}`);
  assert.equal(check.fix, '', `${client} PASS row must not print a fix line`);
  assert.ok(existsSync(getConfigPath(client, home, ws)),
    `${client} config file not written at ${getConfigPath(client, home, ws)}`);
  return check;
}

test('#86 init --mcp=<client> --minimal and doctor --json for all 12 clients in isolated HOME', () => {
  for (const client of CLIENTS) {
    const base = mkdtempSync(join(tmpdir(), `scopekeep-86-${client}-`));
    const { home, ws, env } = isolatedEnv(base);

    try {
      const initRes = runCli(['init', '--mcp=' + client, '--minimal'], ws, env);
      assert.equal(initRes.status, 0,
        `${client} init failed:\n${combinedOutput(initRes)}`);

      const doc = doctorPayload(env, ws);
      assertClientConfigured(doc, client, home, ws);

      // Every doctor check must be PASS/INFO/WARN — never FAIL (except none).
      for (const c of doc.checks) {
        assert.ok(['PASS', 'INFO', 'WARN'].includes(c.state),
          `${client}: ${c.label} must not be FAIL, got ${JSON.stringify(c)}`);
      }

      rmSync(base, TEMP_RM_OPTS);
    } catch (err) {
      try { rmSync(base, TEMP_RM_OPTS); } catch (_) {}
      throw err;
    }
  }
});

test('#86 clean machine doctor reports 0 failures and all new-client checks are INFO/WARN', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-86-clean-'));
  const { home, ws, env } = isolatedEnv(base);

  try {
    const doc = doctorPayload(env, ws);
    assert.equal(doc.failures, 0,
      `clean machine expected 0 failures: ${JSON.stringify(doc.checks.filter(c => c.state === 'FAIL'))}`);

    // All new-client checks are undetected → INFO or (if an env binary is
    // present) WARN with not-configured wording, never FAIL/broken.
    for (const label of Object.values(EXPECTED_DOCTOR_LABELS)) {
      const check = findCheck(doc, label);
      assert.ok(['INFO', 'WARN'].includes(check.state),
        `${label} expected INFO/WARN on clean machine, got ${JSON.stringify(check)}`);
      assert.doesNotMatch(check.detail || '', /broken/i, `${label} detail must not say broken`);
      if (check.state === 'INFO') {
        assert.equal(check.fix, '', `${label} INFO row must not print a fix line`);
      }
    }

    // Editor launch config check is INFO/skipped when nothing configured.
    const launchCheck = doc.checks.find(c => c.label === 'Editor launch config');
    assert.ok(['INFO', 'PASS'].includes(launchCheck?.state),
      `Editor launch config expected INFO/PASS on clean machine, got ${JSON.stringify(launchCheck)}`);

    rmSync(base, TEMP_RM_OPTS);
  } catch (err) {
    try { rmSync(base, TEMP_RM_OPTS); } catch (_) {}
    throw err;
  }
});

test('#86 Codex CLI: appends [mcp_servers.scopekeep] preserving existing TOML', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-86-codex-'));
  const { home, ws, env } = isolatedEnv(base);

  try {
    mkdirSync(join(home, '.codex'), { recursive: true });
    const codexPath = join(home, '.codex', 'config.toml');
    const existing = `# user config\nmodel = "gpt-5"\n\n[mcp_servers.other]\ncommand = "other"\nargs = ["--x"]\n\n# doc for next\n[profiles.fast]\nmodel = "gpt-5-mini"\n`;
    writeFileSync(codexPath, existing, 'utf8');

    const initRes = runCli(['init', '--mcp=codex', '--minimal'], ws, env);
    assert.equal(initRes.status, 0, `${combinedOutput(initRes)}`);
    assert.match(combinedOutput(initRes), /scopekeep-backup/, 'Codex config should be backed up before modification');

    const next = readFileSync(codexPath, 'utf8');
    assert.ok(next.includes('model = "gpt-5"'), 'existing model preserved');
    assert.ok(next.includes('[mcp_servers.other]'), 'existing mcp_servers.other preserved');
    assert.ok(next.includes('[profiles.fast]'), 'existing profiles.fast preserved');
    assert.ok(next.includes('[mcp_servers.scopekeep]'), 'new [mcp_servers.scopekeep] section present');
    assert.ok(next.includes('command ='), 'scopekeep command present');

    const backups = readdirSync(join(home, '.codex')).filter(f => f.includes('.scopekeep-backup-'));
    assert.ok(backups.length > 0, 'expected at least one Codex backup file');

    const doc = doctorPayload(env, ws);
    assertClientConfigured(doc, 'codex', home, ws);

    rmSync(base, TEMP_RM_OPTS);
  } catch (err) {
    try { rmSync(base, TEMP_RM_OPTS); } catch (_) {}
    throw err;
  }
});

test('#86 Codex CLI: invalid existing TOML is left unchanged (never clobbered)', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-86-codex-bad-'));
  const { home, ws, env } = isolatedEnv(base);

  try {
    mkdirSync(join(home, '.codex'), { recursive: true });
    const codexPath = join(home, '.codex', 'config.toml');
    writeFileSync(codexPath, 'model = "gpt-5"\n[unclosed table\n', 'utf8');

    const initRes = runCli(['init', '--mcp=codex', '--minimal'], ws, env);
    // The invalid config cannot be clobbered; check the error output and that
    // the file is byte-identical, then doctor FAILs.
    assert.match(combinedOutput(initRes), /Existing config left unchanged/, 'invalid TOML must not be modified');
    assert.equal(readFileSync(codexPath, 'utf8'), 'model = "gpt-5"\n[unclosed table\n', 'invalid TOML left byte-identical');

    const backups = readdirSync(join(home, '.codex')).filter(f => f.includes('.scopekeep-backup-'));
    assert.equal(backups.length, 0, 'no backup should be created when nothing is written');

    const doc = doctorPayload(env, ws);
    const check = findCheck(doc, 'Codex MCP');
    assert.equal(check.state, 'FAIL', `invalid TOML must FAIL doctor, got ${JSON.stringify(check)}`);
    assert.match(check.detail || '', /invalid TOML/);

    rmSync(base, TEMP_RM_OPTS);
  } catch (err) {
    try { rmSync(base, TEMP_RM_OPTS); } catch (_) {}
    throw err;
  }
});

test('#86 Continue: writes .continue/mcpServers/scopekeep.yaml (YAML), updates legacy config.json when present', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-86-continue-'));
  const { home, ws, env } = isolatedEnv(base);

  try {
    mkdirSync(join(ws, '.continue', 'mcpServers'), { recursive: true });
    const yamlPath = join(ws, '.continue', 'mcpServers', 'scopekeep.yaml');

    const initRes = runCli(['init', '--mcp=continue', '--minimal'], ws, env);
    assert.equal(initRes.status, 0, `${combinedOutput(initRes)}`);
    assert.ok(existsSync(yamlPath), 'Continue YAML config must be written');

    const yaml = readFileSync(yamlPath, 'utf8');
    assert.ok(yaml.includes('name: ScopeKeep'), 'Continue YAML name present');
    assert.ok(yaml.includes('schema: v1'), 'Continue YAML schema present');
    assert.ok(yaml.includes('mcpServers:'), 'Continue YAML mcpServers present');
    assert.ok(yaml.includes('- name: scopekeep'), 'scopekeep entry present');

    const doc = doctorPayload(env, ws);
    assertClientConfigured(doc, 'continue', home, ws);

    // Legacy config.json also updated when it already exists.
    const legacyPath = join(home, '.continue', 'config.json');
    mkdirSync(join(home, '.continue'), { recursive: true });
    writeFileSync(legacyPath, JSON.stringify({ mcpServers: [{ name: 'other', command: 'x' }] }), 'utf8');
    const initRes2 = runCli(['init', '--mcp=continue', '--minimal'], ws, env);
    assert.equal(initRes2.status, 0, `${combinedOutput(initRes2)}`);
    const legacy = JSON.parse(readFileSync(legacyPath, 'utf8'));
    assert.ok(legacy.mcpServers.some(s => s.name === 'scopekeep'), 'legacy config.json updated with scopekeep');
    assert.ok(legacy.mcpServers.some(s => s.name === 'other'), 'legacy other entry preserved');

    rmSync(base, TEMP_RM_OPTS);
  } catch (err) {
    try { rmSync(base, TEMP_RM_OPTS); } catch (_) {}
    throw err;
  }
});

test('#86 Zed: merges context_servers.scopekeep into JSONC preserving comments', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-86-zed-'));
  const { home, ws, env } = isolatedEnv(base);

  try {
    mkdirSync(join(home, '.config', 'zed'), { recursive: true });
    const zedPath = join(home, '.config', 'zed', 'settings.json');
    const existing = `// Zed settings\n{\n  // theme\n  "theme": "One Dark",\n  "context_servers": {\n    "other": { "command": "other" }\n  }\n}\n`;
    writeFileSync(zedPath, existing, 'utf8');

    const initRes = runCli(['init', '--mcp=zed', '--minimal'], ws, env);
    assert.equal(initRes.status, 0, `${combinedOutput(initRes)}`);

    const next = readFileSync(zedPath, 'utf8');
    assert.ok(next.includes('// Zed settings'), 'Zed JSONC comment preserved');
    assert.ok(next.includes('// theme'), 'inline comment preserved');
    assert.ok(next.includes('"theme": "One Dark"'), 'existing setting preserved');
    assert.ok(next.includes('"other"'), 'existing context_servers.other preserved');
    assert.ok(next.includes('"scopekeep"'), 'Zed scopekeep server merged');

    const backups = readdirSync(join(home, '.config', 'zed')).filter(f => f.includes('.scopekeep-backup-'));
    assert.ok(backups.length > 0, 'expected at least one Zed backup file');

    const doc = doctorPayload(env, ws);
    assertClientConfigured(doc, 'zed', home, ws);

    rmSync(base, TEMP_RM_OPTS);
  } catch (err) {
    try { rmSync(base, TEMP_RM_OPTS); } catch (_) {}
    throw err;
  }
});

test('#86 Zed: invalid JSONC is left unchanged with an error', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-86-zed-bad-'));
  const { home, ws, env } = isolatedEnv(base);

  try {
    mkdirSync(join(home, '.config', 'zed'), { recursive: true });
    const zedPath = join(home, '.config', 'zed', 'settings.json');
    writeFileSync(zedPath, '{ "context_servers": }', 'utf8');

    const initRes = runCli(['init', '--mcp=zed', '--minimal'], ws, env);
    assert.match(combinedOutput(initRes), /Existing config left unchanged/, 'invalid JSONC must not be modified');
    assert.equal(readFileSync(zedPath, 'utf8'), '{ "context_servers": }', 'invalid JSONC left byte-identical');

    const backups = readdirSync(join(home, '.config', 'zed')).filter(f => f.includes('.scopekeep-backup-'));
    assert.equal(backups.length, 0, 'no backup when nothing is written');

    const doc = doctorPayload(env, ws);
    const check = findCheck(doc, 'Zed MCP');
    assert.equal(check.state, 'FAIL', `invalid JSONC must FAIL doctor, got ${JSON.stringify(check)}`);
    assert.match(check.detail || '', /invalid JSON/);

    rmSync(base, TEMP_RM_OPTS);
  } catch (err) {
    try { rmSync(base, TEMP_RM_OPTS); } catch (_) {}
    throw err;
  }
});

test('#86 doctor flags bare npx/node in GUI client configs', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-86-bare-'));
  const { home, ws, env } = isolatedEnv(base);

  try {
    // Write a bare-node Cursor config directly (simulating a pre-existing bad config).
    mkdirSync(join(home, '.cursor'), { recursive: true });
    const cursorPath = join(home, '.cursor', 'mcp.json');
    writeFileSync(cursorPath, JSON.stringify({ mcpServers: { scopekeep: { command: 'node', args: [INDEX_JS] } } }), 'utf8');

    const doc = doctorPayload(env, ws);
    // Cursor MCP itself is PASS (valid JSON + server present); the bare `node`
    // command is caught by the Editor launch config check.
    const cursorCheck = findCheck(doc, 'Cursor MCP');
    assert.equal(cursorCheck.state, 'PASS', `Cursor MCP should be PASS (valid config), got ${JSON.stringify(cursorCheck)}`);

    const launchCheck = findCheck(doc, 'Editor launch config');
    assert.ok(launchCheck.state === 'WARN' || launchCheck.state === 'FAIL',
      `Editor launch config should flag bare node, got ${JSON.stringify(launchCheck)}`);
    assert.match(launchCheck.detail || '', /bare "node"/i, `Expected bare "node" flagged, got: ${launchCheck.detail}`);
    assert.match(launchCheck.fix || '', /scopekeep init/, `Expected fix to mention scopekeep init, got: ${launchCheck.fix}`);

    rmSync(base, TEMP_RM_OPTS);
  } catch (err) {
    try { rmSync(base, TEMP_RM_OPTS); } catch (_) {}
    throw err;
  }
});

test('#86 init --dry-run writes nothing for every client', () => {
  for (const client of CLIENTS) {
    const base = mkdtempSync(join(tmpdir(), `scopekeep-86-dry-${client}-`));
    const { home, ws, env } = isolatedEnv(base);

    try {
      const initRes = runCli(['init', '--mcp=' + client, '--minimal', '--dry-run'], ws, env);
      assert.equal(initRes.status, 0, `${client} dry-run failed: ${combinedOutput(initRes)}`);
      assert.match(initRes.stdout, /--dry-run: no files were written/);
      assert.equal(existsSync(getConfigPath(client, home, ws)), false,
        `${client} dry-run must not write config`);
      rmSync(base, TEMP_RM_OPTS);
    } catch (err) {
      try { rmSync(base, TEMP_RM_OPTS); } catch (_) {}
      throw err;
    }
  }
});

test('#86 invalid editor exits 2 with Unknown editor message', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-86-invalid-'));
  const { home, ws, env } = isolatedEnv(base);

  try {
    const bad = runCli(['init', '--mcp=notaneditor', '--minimal'], ws, env);
    assert.equal(bad.status, 2, `invalid editor expected exit 2, got ${bad.status}`);
    assert.match(bad.stderr, /Unknown editor/, `expected "Unknown editor", got: ${bad.stderr}`);
    rmSync(base, TEMP_RM_OPTS);
  } catch (err) {
    try { rmSync(base, TEMP_RM_OPTS); } catch (_) {}
    throw err;
  }
});

test('#86 aliases: gemini -> gemini-cli, claude -> claude-desktop, vs-code -> vscode', () => {
  for (const [alias, canonical] of [['gemini', 'gemini-cli'], ['claude', 'claude-desktop'], ['vs-code', 'vscode']]) {
    const base = mkdtempSync(join(tmpdir(), `scopekeep-86-alias-${alias}-`));
    const { home, ws, env } = isolatedEnv(base);

    try {
      const initRes = runCli(['init', '--mcp=' + alias, '--minimal'], ws, env);
      assert.equal(initRes.status, 0, `${alias} init failed: ${combinedOutput(initRes)}`);
      assert.ok(existsSync(getConfigPath(canonical, home, ws)),
        `alias ${alias} must write canonical config at ${getConfigPath(canonical, home, ws)}`);

      const doc = doctorPayload(env, ws);
      assertClientConfigured(doc, canonical, home, ws);

      rmSync(base, TEMP_RM_OPTS);
    } catch (err) {
      try { rmSync(base, TEMP_RM_OPTS); } catch (_) {}
      throw err;
    }
  }
});

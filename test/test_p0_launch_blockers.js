import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));

function runCli(args, cwd = REPO, env = {}) {
  return spawnSync(process.execPath, [join(REPO, 'index.js'), ...args], {
    cwd, encoding: 'utf8', timeout: 30000,
    env: { ...process.env, NODE_ENV: 'test', ...env },
  });
}

test('#4 --help, help, --version exit 0; unknown command exits 2', () => {
  for (const arg of ['--help', 'help', '-h']) {
    const r = runCli([arg]);
    assert.equal(r.status, 0, `${arg} should exit 0`);
    assert.match(r.stdout, /Usage:/);
    assert.match(r.stdout, /doctor/);
  }
  for (const arg of ['--version', '-v']) {
    const r = runCli([arg]);
    assert.equal(r.status, 0);
    assert.equal(r.stdout.trim(), pkg.version);
  }
  const bad = runCli(['definitely-not-a-command']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Unknown command/);
});

test('#3 generated VS Code config launches the scoped pinned package without bare npx', async () => {
  const { writeVSCodeConfig, PINNED_PACKAGE } = await import('../bin/init.js');
  const ws = mkdtempSync(join(tmpdir(), 'scopekeep-p0-vscode-'));
  assert.equal(writeVSCodeConfig('fixture', ws), true);
  const config = JSON.parse(readFileSync(join(ws, '.vscode', 'mcp.json'), 'utf8'));
  assert.match(config.servers.scopekeep.command, /(^|[\\/])(node|npx)(\.cmd|\.exe)?$/i);
  assert.notEqual(config.servers.scopekeep.command, 'npx');
  assert.deepEqual(config.servers.scopekeep.args.slice(-2), ['-y', PINNED_PACKAGE]);
  assert.equal(PINNED_PACKAGE, `${pkg.name}@${pkg.version}`);
  assert.equal(PINNED_PACKAGE, '@zainbaluch/scopekeep@3.0.0-alpha.3');
});

test('#3/#7 invalid existing JSON config is refused and left unchanged', async () => {
  const { writeVSCodeConfig } = await import('../bin/init.js');
  const ws = mkdtempSync(join(tmpdir(), 'scopekeep-p0-invalid-'));
  mkdirSync(join(ws, '.vscode'), { recursive: true });
  const path = join(ws, '.vscode', 'mcp.json');
  writeFileSync(path, '{ not json', 'utf8');
  assert.equal(writeVSCodeConfig('fixture', ws), false);
  assert.equal(readFileSync(path, 'utf8'), '{ not json');
});

test('#7 existing config is backed up before modification', async () => {
  const { writeVSCodeConfig } = await import('../bin/init.js');
  const ws = mkdtempSync(join(tmpdir(), 'scopekeep-p0-backup-'));
  mkdirSync(join(ws, '.vscode'), { recursive: true });
  writeFileSync(join(ws, '.vscode', 'mcp.json'),
    JSON.stringify({ servers: { other: { command: 'other' } } }), 'utf8');
  assert.equal(writeVSCodeConfig('fixture', ws), true);
  const files = readdirSync(join(ws, '.vscode'));
  assert.ok(files.some(f => f.includes('.scopekeep-backup-')), 'backup file should exist');
  const config = JSON.parse(readFileSync(join(ws, '.vscode', 'mcp.json'), 'utf8'));
  assert.ok(config.servers.other, 'existing servers preserved');
  assert.ok(config.servers.scopekeep, 'scopekeep added');
});

test('#3/#32 doctor inspection fails broken, unpinned, and legacy unscoped configs, passes scoped pinned', async () => {
  const { inspectVSCodeConfig } = await import('../bin/diagnostics.js');
  const ws = mkdtempSync(join(tmpdir(), 'scopekeep-p0-doctor-'));
  mkdirSync(join(ws, '.vscode'), { recursive: true });
  const path = join(ws, '.vscode', 'mcp.json');
  const write = (server) => writeFileSync(path, JSON.stringify({ servers: { scopekeep: server } }), 'utf8');

  write({ type: 'stdio', command: 'node', args: ['${workspaceFolder}/index.js'] });
  let result = inspectVSCodeConfig(ws);
  assert.equal(result.configured, true);
  assert.equal(result.valid, false);
  assert.match(result.reason, /does not exist/);

  // Legacy unscoped configs must be flagged with a migration hint
  for (const legacySpec of ['scopekeep', 'scopekeep@latest', 'scopekeep@3.0.0-alpha.2']) {
    write({ type: 'stdio', command: 'npx', args: ['-y', legacySpec] });
    result = inspectVSCodeConfig(ws);
    assert.equal(result.valid, false, `${legacySpec} must fail doctor`);
    assert.match(result.reason, /legacy unscoped/i);
    assert.match(result.reason, /@zainbaluch\/scopekeep@/);
  }

  // Unpinned scoped specs must be rejected
  for (const unpinnedSpec of ['@zainbaluch/scopekeep', '@zainbaluch/scopekeep@latest', '@zainbaluch/scopekeep@alpha']) {
    write({ type: 'stdio', command: 'npx', args: ['-y', unpinnedSpec] });
    result = inspectVSCodeConfig(ws);
    assert.equal(result.valid, false, `${unpinnedSpec} must fail doctor`);
    assert.match(result.reason, /unpinned/i);
    assert.match(result.reason, /@zainbaluch\/scopekeep@/);
  }

  // Scoped semver-pinned package must pass
  write({ type: 'stdio', command: 'npx', args: ['-y', `${pkg.name}@${pkg.version}`] });
  result = inspectVSCodeConfig(ws);
  assert.equal(result.valid, true);
});

test('#32 server.json and package.json scoped identity stay in sync', () => {
  const serverJson = JSON.parse(readFileSync(join(REPO, 'server.json'), 'utf8'));
  assert.equal(pkg.name, '@zainbaluch/scopekeep');
  assert.equal(pkg.publishConfig?.access, 'public');
  assert.equal(pkg.mcpName, 'io.github.ZayniBaloch/scopekeep');
  assert.equal(serverJson.name, 'io.github.ZayniBaloch/scopekeep');
  assert.equal(serverJson.version, pkg.version);
  assert.equal(serverJson.packages[0].identifier, pkg.name);
  assert.equal(serverJson.packages[0].version, pkg.version);
});

test('#7 post-commit hook: existing hook preserved + backed up, husky dir respected', async () => {
  const { installPostCommitHook } = await import('../bin/init.js');
  const ws = mkdtempSync(join(tmpdir(), 'scopekeep-p0-hook-'));
  const hooksDir = join(ws, '.git', 'hooks');
  mkdirSync(hooksDir, { recursive: true });
  writeFileSync(join(hooksDir, 'post-commit'), '#!/bin/sh\necho my-own-hook\n', { mode: 0o755 });

  installPostCommitHook(ws);
  const hook = readFileSync(join(hooksDir, 'post-commit'), 'utf8');
  assert.match(hook, /my-own-hook/, 'existing hook content preserved');
  assert.match(hook, /ScopeKeep Git Commit Ingestion Hook/);
  const pinnedRe = new RegExp(`${pkg.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}@${pkg.version.replaceAll('.', '\\.')}`);
  assert.ok(
    pinnedRe.test(hook) || /index\.js['"]?\s+ingest\s+"\$PWD"\s+5/.test(hook),
    `hook must invoke pinned package or absolute local index.js, got:\n${hook}`
  );
  assert.doesNotMatch(hook, /^\s*npx\s+/m, 'hook must not rely on bare npx on minimal GUI PATH');
  assert.ok(readdirSync(hooksDir).some(f => f.includes('.scopekeep-backup-')), 'hook backup exists');

  // Second run is a no-op (marker present).
  installPostCommitHook(ws);
  assert.equal(readFileSync(join(hooksDir, 'post-commit'), 'utf8'), hook);

  // A husky-managed hooks directory is used instead of .git/hooks.
  // (core.hooksPath is also honored via `git config --get core.hooksPath`
  // in resolveHooksDir; some sandboxes force that value, so the husky
  // directory fallback is what can be exercised everywhere.)
  const ws2 = mkdtempSync(join(tmpdir(), 'scopekeep-p0-hookspath-'));
  mkdirSync(join(ws2, '.husky'), { recursive: true });
  installPostCommitHook(ws2);
  assert.ok(existsSync(join(ws2, '.husky', 'post-commit')), 'hook installed under .husky');
});

test('#7 init --dry-run writes nothing; invalid editor exits 2', () => {
  const ws = mkdtempSync(join(tmpdir(), 'scopekeep-p0-dryrun-'));
  const home = mkdtempSync(join(tmpdir(), 'scopekeep-p0-home-'));
  const r = runCli(['init', '--mcp=vscode', '--dry-run'], ws, { HOME: home });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /--dry-run: no files were written/);
  assert.equal(existsSync(join(ws, '.vscode')), false);
  assert.equal(existsSync(join(ws, '.cursorrules')), false);

  const bad = runCli(['init', '--mcp=vsocde'], ws, { HOME: home });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Unknown editor/);
});

test('#7 init --minimal writes only the editor MCP config', () => {
  const ws = mkdtempSync(join(tmpdir(), 'scopekeep-p0-minimal-'));
  const home = mkdtempSync(join(tmpdir(), 'scopekeep-p0-home2-'));
  spawnSync('git', ['init', '-q'], { cwd: ws });
  const r = runCli(['init', '--mcp=vscode', '--minimal'], ws, { HOME: home });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(existsSync(join(ws, '.vscode', 'mcp.json')));
  assert.equal(existsSync(join(ws, '.cursorrules')), false);
  assert.equal(existsSync(join(ws, '.git', 'hooks', 'post-commit')), false);
});

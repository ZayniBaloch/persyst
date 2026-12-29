#!/usr/bin/env node

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { shouldUseColor, formatCliError } from '../src/cli-ux.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_JS = join(REPO, 'index.js');
const pkg = JSON.parse(await (await import('node:fs/promises')).readFile(join(REPO, 'package.json'), 'utf8'));

function runCli(args, env = {}) {
  return spawnSync(process.execPath, [INDEX_JS, ...args], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 20000,
    env: { ...process.env, NODE_ENV: 'test', ...env }
  });
}

const COMMANDS = [
  'init', 'setup', 'doctor', 'status', 'ingest', 'extract', 'export', 'import',
  'privacy-export', 'purge-workspace', 'purge-global', 'savings', 'roi',
  'uninstall', 'aider', 'worker', 'monitor', 'daemon'
];

test('root help includes examples, first-run init, --version, and --debug', () => {
  const help = runCli(['--help']);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /scopekeep init/);
  assert.match(help.stdout, /Examples:/);
  assert.match(help.stdout, /--debug/);
  assert.match(help.stdout, /--version/);
});

test('--version prints the package version with no extra flags', () => {
  const version = runCli(['--version']);
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), pkg.version);
});

test('every command --help exits 0 and includes an example', () => {
  for (const command of COMMANDS) {
    const result = runCli([command, '--help']);
    assert.equal(result.status, 0, `${command} --help failed: ${result.stderr}`);
    assert.match(result.stdout, /Usage:/, `${command} help missing Usage`);
    assert.match(result.stdout, /scopekeep /, `${command} help missing an example`);
  }
});

test('CLI errors omit stack traces unless --debug is set', () => {
  const missing = runCli(['import']);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /Usage: scopekeep import/);
  assert.doesNotMatch(missing.stderr, /\n\s+at /);

  const unknown = runCli(['definitely-not-a-command']);
  assert.equal(unknown.status, 2);
  assert.doesNotMatch(unknown.stderr, /\n\s+at /);

  const formatted = formatCliError(new Error('boom'), { debug: false });
  assert.equal(formatted, 'boom');
  const debugFormatted = formatCliError(Object.assign(new Error('boom'), { stack: 'Error: boom\n    at test' }), { debug: true });
  assert.match(debugFormatted, /at test/);
});

test('NO_COLOR, CI, and --no-color disable ANSI output', () => {
  assert.equal(shouldUseColor({ env: { NO_COLOR: '1' }, stdout: { isTTY: true }, argv: [] }), false);
  assert.equal(shouldUseColor({ env: { CI: 'true' }, stdout: { isTTY: true }, argv: [] }), false);
  assert.equal(shouldUseColor({ env: {}, stdout: { isTTY: true }, argv: ['--no-color'] }), false);
  assert.equal(shouldUseColor({ env: {}, stdout: { isTTY: false }, argv: [] }), false);

  const ws = mkdtempSync(join(tmpdir(), 'scopekeep-cli-ux-'));
  const savings = spawnSync(process.execPath, [INDEX_JS, 'savings'], {
    cwd: ws,
    encoding: 'utf8',
    timeout: 20000,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      NO_COLOR: '1',
      SCOPEKEEP_WORKSPACE_ROOT: ws,
      SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1'
    }
  });
  assert.equal(savings.status, 0, savings.stderr);
  assert.doesNotMatch(savings.stdout, /\u001b\[/);
});

test('init --dry-run needs no flags and init help documents the zero-flag default', () => {
  const help = runCli(['init', '--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /scopekeep init$/m);
  assert.match(help.stdout, /auto-detect/);

  const dry = runCli(['init', '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /--dry-run: no files were written/);
});

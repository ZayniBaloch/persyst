import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseRequestedEditors, writeVSCodeConfig, PINNED_PACKAGE } from '../bin/init.js';

const workspace = mkdtempSync(join(tmpdir(), 'scopekeep-vscode-'));

assert.deepEqual(parseRequestedEditors(['--mcp', 'vscode,cursor']), ['vscode', 'cursor']);
assert.deepEqual(parseRequestedEditors(['--mcp=vscode,claude-code']), ['vscode', 'claude-code']);

writeVSCodeConfig('fixture-project', workspace);

const config = JSON.parse(readFileSync(join(workspace, '.vscode', 'mcp.json'), 'utf8'));
assert.equal(config.servers.scopekeep.type, 'stdio');
assert.match(config.servers.scopekeep.command, /(^|[\\/])(node|npx)(\.cmd|\.exe)?$/i);
assert.notEqual(config.servers.scopekeep.command, 'npx');
assert.deepEqual(config.servers.scopekeep.args.slice(-2), ['-y', PINNED_PACKAGE]);
assert.equal(config.servers.scopekeep.env.SCOPEKEEP_PROJECT, 'fixture-project');
assert.equal(config.servers.scopekeep.env.SCOPEKEEP_WORKSPACE_ROOT, '${workspaceFolder}');

console.log('VS Code integration: config merge, portable workspace scope, and both CLI flag forms verified.');

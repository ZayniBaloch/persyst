#!/usr/bin/env node

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

const GUIDES = [
  'docs/prerequisites.md',
  'docs/quickstart.md',
  'docs/editors.md',
  'docs/troubleshooting.md',
  'docs/windows-wsl.md',
  'docs/profiles.md'
];

test('required docs guides exist and README stays scannable', () => {
  for (const relative of GUIDES) {
    assert.equal(existsSync(join(REPO, relative)), true, `${relative} must exist`);
  }
  const readme = readFileSync(join(REPO, 'README.md'), 'utf8');
  assert.match(readme, /docs\/prerequisites\.md/);
  assert.match(readme, /docs\/quickstart\.md/);
  assert.match(readme, /docs\/editors\.md/);
  assert.match(readme, /docs\/troubleshooting\.md/);
  assert.match(readme, /docs\/windows-wsl\.md/);
  assert.match(readme, /docs\/profiles\.md/);
  assert.ok(readme.split('\n').length < 220, 'README should stay short; deep content belongs in docs/');
});

test('troubleshooting maps every doctor check label', () => {
  const troubleshooting = readFileSync(join(REPO, 'docs/troubleshooting.md'), 'utf8');
  for (const label of [
    'Node.js', 'npm', 'git', 'Data dir write', 'SQLite driver', 'Vector backend',
    'Memory mode', 'Workspace access', 'SQLite integrity', 'Database encryption',
    'Editors detected', 'VS Code MCP', 'Cursor MCP', 'Claude Code MCP',
    'Claude Desktop', 'Continue MCP', 'Gemini MCP', 'Aider MCP',
    'Portable boundary', 'Claude compaction', 'Git post-commit hook',
    'MCP server startup', 'Transcript capture', 'Doctor'
  ]) {
    assert.match(troubleshooting, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('#53 public HTML docs describe core as the default profile', () => {
  const docs = readFileSync(join(REPO, 'docs/docs.html'), 'utf8');
  const index = readFileSync(join(REPO, 'docs/index.html'), 'utf8');
  assert.match(docs, /SCOPEKEEP_TOOL_PROFILE/);
  assert.match(docs, /--profile core\|full\|compact/);
  assert.match(docs, /default <code>core<\/code> profile exposes 8 tools/);
  assert.doesNotMatch(docs, /All 23 MCP Tools/);
  assert.match(docs, /All 23 Registered MCP Tools \(full profile\)/);
  assert.match(index, /8 Tools/);
  assert.doesNotMatch(index, /23 Tools/);
  const leftover = [...docs.matchAll(/23/g), ...index.matchAll(/23/g)];
  for (const match of leftover) {
    const source = match.input;
    const start = Math.max(0, match.index - 80);
    const snippet = source.slice(start, match.index + 80);
    assert.match(snippet, /full|opt-in|complete|profile/i, `bare 23-tool claim: ${snippet}`);
  }
});

test('#72 docs version pins match package.json and link rendered troubleshooting', () => {
  const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
  const filesToCheck = [
    'README.md',
    ...GUIDES,
    'docs/docs.html',
    'docs/index.html',
    'docs/script.js',
    'opencode.json'
  ];
  for (const rel of filesToCheck) {
    const content = readFileSync(join(REPO, rel), 'utf8');
    const pins = [...content.matchAll(/@zainbaluch\/scopekeep@([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)/g)];
    assert.ok(pins.length > 0, `${rel} should contain at least one pinned @zainbaluch/scopekeep@<version> spec`);
    for (const [, pinnedVersion] of pins) {
      assert.equal(pinnedVersion, pkg.version, `${rel} pins ${pinnedVersion} but package.json is ${pkg.version}`);
    }
  }

  const serverJson = JSON.parse(readFileSync(join(REPO, 'server.json'), 'utf8'));
  assert.equal(serverJson.version, pkg.version, 'server.json version must match package.json');
  assert.equal(serverJson.packages?.[0]?.version, pkg.version, 'server.json packages[0].version must match package.json');

  const docsHtml = readFileSync(join(REPO, 'docs/docs.html'), 'utf8');
  assert.doesNotMatch(docsHtml, /href="troubleshooting\.md"/, 'docs/docs.html must not link raw relative troubleshooting.md under .nojekyll');
  assert.match(
    docsHtml,
    /href="https:\/\/github\.com\/ZayniBaloch\/persyst\/blob\/master\/docs\/troubleshooting\.md"/,
    'docs/docs.html should link to the rendered GitHub blob URL for docs/troubleshooting.md'
  );
});

test('#74 README dist-tag wording matches alpha-only publish workflow and separates callout paragraphs', () => {
  const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
  const readme = readFileSync(join(REPO, 'README.md'), 'utf8');
  if (pkg.version.includes('-')) {
    assert.doesNotMatch(readme, /not `latest`/i, 'README must not claim alpha is "not latest" while npm latest points at an alpha');
    assert.match(readme, /`latest` also points at the newest alpha/i);
  }
  if (readme.includes('**Unreleased on `master`')) {
    assert.match(readme, />\r?\n> \*\*Unreleased on `master`/, 'Unreleased callout must be separated by a blank ">" line');
  }
  const ci = readFileSync(join(REPO, '.github/workflows/ci.yml'), 'utf8');
  assert.match(ci, /npm dist-tag add "@zainbaluch\/scopekeep@\$PKG_VERSION" latest/, 'publish job must keep latest synced with alpha while no stable release exists');
  assert.match(ci, /LATEST_TAG=\$\(npm view @zainbaluch\/scopekeep dist-tags\.latest/, 'verify step must assert latest tag stays synced for alpha-only releases');
});

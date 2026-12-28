import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
const expectedPinnedSpec = `scopekeep@${pkg.version}`;

test('#29 landing page and docs match live tool count from src/tools.js and have no stale claims', async () => {
  const { registerTools } = await import('../src/tools.js');
  const { closeDatabase } = await import('../src/database.js');
  const registeredNames = [];
  const mockServer = {
    tool(name) {
      registeredNames.push(name);
    }
  };
  const toolCount = registerTools(mockServer, { mode: 'full' });
  closeDatabase();

  assert.equal(toolCount, registeredNames.length);
  assert.ok(toolCount >= 23, `expected at least 23 tools, got ${toolCount}`);

  const indexHtml = readFileSync(join(REPO, 'docs', 'index.html'), 'utf8');
  const docsHtml = readFileSync(join(REPO, 'docs', 'docs.html'), 'utf8');
  const scriptJs = readFileSync(join(REPO, 'docs', 'script.js'), 'utf8');
  const readmeMd = readFileSync(join(REPO, 'README.md'), 'utf8');
  const serverJson = JSON.parse(readFileSync(join(REPO, 'server.json'), 'utf8'));

  // 1. No stale "21 tools" / "21 MCP Tools" anywhere in docs/
  assert.doesNotMatch(indexHtml, /\b21\s+(?:MCP\s+)?Tools\b/i, 'docs/index.html must not claim 21 tools');
  assert.doesNotMatch(docsHtml, /\b21\s+(?:MCP\s+)?Tools\b/i, 'docs/docs.html must not claim 21 tools');

  // Exact live tool count must appear in both docs pages
  assert.ok(indexHtml.includes(`${toolCount} Tools`), `docs/index.html should state "${toolCount} Tools"`);
  assert.ok(indexHtml.includes(`${toolCount} MCP Tools`), `docs/index.html should state "${toolCount} MCP Tools"`);
  assert.ok(docsHtml.includes(`All ${toolCount} Registered MCP Tools`), `docs/docs.html should state "All ${toolCount} Registered MCP Tools"`);

  // Every registered tool in src/tools.js must be documented in docs/docs.html
  for (const name of registeredNames) {
    assert.ok(docsHtml.includes(`<code>${name}</code>`), `docs/docs.html must document tool "${name}"`);
  }

  // 2. No unmeasured "60 seconds" claim
  assert.doesNotMatch(indexHtml, /60\s+seconds/i, 'docs/index.html must not claim 60 seconds');
  assert.doesNotMatch(docsHtml, /60\s+seconds/i, 'docs/docs.html must not claim 60 seconds');
  assert.doesNotMatch(readmeMd, /60\s+seconds/i, 'README.md must not claim 60 seconds');

  // 3. No default-MiniLM "~50 MB model" claim; honest slim default + optional @huggingface/transformers
  assert.doesNotMatch(indexHtml, /~50\s*MB\s+model/i, 'docs/index.html must not claim default ~50 MB MiniLM cache');
  assert.doesNotMatch(docsHtml, /~50\s*MB\s+.*MiniLM/i, 'docs/docs.html must not claim default ~50 MB MiniLM cache');
  assert.match(indexHtml, /@huggingface\/transformers/);
  assert.match(docsHtml, /@huggingface\/transformers/);

  // 4. Visible public alpha badge on landing page
  assert.match(indexHtml, /Public alpha/i, 'docs/index.html must include visible Public alpha badge');

  // 5. Pinned quickstart version matches package.json across README, docs, and script.js
  assert.ok(readmeMd.includes(expectedPinnedSpec), `README.md must pin ${expectedPinnedSpec}`);
  assert.ok(docsHtml.includes(expectedPinnedSpec), `docs/docs.html must pin ${expectedPinnedSpec}`);
  assert.ok(scriptJs.includes(expectedPinnedSpec), `docs/script.js must pin ${expectedPinnedSpec}`);
  assert.doesNotMatch(docsHtml, /scopekeep@latest/, 'docs/docs.html must not recommend scopekeep@latest');
  assert.doesNotMatch(scriptJs, /scopekeep@latest/, 'docs/script.js must not recommend scopekeep@latest');

  // 6. Positioning consistency: README, landing, and server.json describe shared default + opt-in sealed
  assert.equal(serverJson.version, pkg.version);
  assert.ok(serverJson.description.length <= 100, `server.json description must be <= 100 chars (got ${serverJson.description.length})`);
  assert.match(serverJson.description, /shared/i);
  assert.match(serverJson.description, /sealed/i);
  assert.match(readmeMd, /shared by default/i);
  assert.match(readmeMd, /sealed mode/i);
  assert.match(indexHtml, /Shared by default/i);
  assert.match(indexHtml, /sealed mode/i);
});

test('#29 VS Code extension default package spec is pinned and matches root package.json version', () => {
  const extPkg = JSON.parse(readFileSync(join(REPO, 'vscode-extension', 'package.json'), 'utf8'));
  const configuredDefault = extPkg.contributes?.configuration?.properties?.['scopekeep.package']?.default;
  assert.equal(
    configuredDefault,
    expectedPinnedSpec,
    `vscode-extension/package.json scopekeep.package default (${configuredDefault}) must match ${expectedPinnedSpec}`
  );

  const extSource = readFileSync(join(REPO, 'vscode-extension', 'extension.js'), 'utf8');
  assert.doesNotMatch(extSource, /scopekeep@latest/, 'vscode-extension/extension.js must not fall back to scopekeep@latest');
  assert.ok(
    extSource.includes(`"${expectedPinnedSpec}"`),
    `vscode-extension/extension.js fallback must match ${expectedPinnedSpec}`
  );
  // Syntax check extension.js cleanly
  const check = spawnSync(process.execPath, ['--check', join(REPO, 'vscode-extension', 'extension.js')], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
});

test('#29 every PERSYST_* env var has a canonical SCOPEKEEP_* equivalent with precedence and alias fallback', async () => {
  const { ENV_ALIASES, getEnv, isEnvEnabled } = await import('../src/env.js');

  const requiredCanonical = [
    'SCOPEKEEP_DIR',
    'SCOPEKEEP_WORKSPACE_ROOT',
    'SCOPEKEEP_WORKSPACE_ID',
    'SCOPEKEEP_DB',
    'SCOPEKEEP_SEALED',
    'SCOPEKEEP_PROJECT',
    'SCOPEKEEP_TOOLSET',
    'SCOPEKEEP_SEARCH_MODE',
    'SCOPEKEEP_AUTO_SUPERSEDE',
    'SCOPEKEEP_HTTP_ENABLED',
    'SCOPEKEEP_HOST',
    'SCOPEKEEP_API_KEY',
    'SCOPEKEEP_TOKEN_FILE',
    'SCOPEKEEP_ALLOWED_ORIGINS',
    'SCOPEKEEP_ENABLE_GENERIC_TOOL',
    'SCOPEKEEP_MAX_BODY_BYTES',
    'SCOPEKEEP_CAPTURE_ENABLED',
    'SCOPEKEEP_AUTO_CONSOLIDATE',
    'SCOPEKEEP_ATTEST_QUERY_TEXT',
    'SCOPEKEEP_REINDEX_ON_START',
    'SCOPEKEEP_UPDATE_RULES',
    'SCOPEKEEP_DEBUG',
    'SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS',
    'SCOPEKEEP_ALLOW_CLOUD_EGRESS',
    'SCOPEKEEP_CONFIG_FILE'
  ];

  for (const canonical of requiredCanonical) {
    const aliases = ENV_ALIASES[canonical];
    assert.ok(Array.isArray(aliases) && aliases.length > 0, `Missing legacy alias mapping for ${canonical}`);

    // Legacy alias alone works
    const legacyOnly = { [aliases[0]]: 'legacy-val' };
    assert.equal(getEnv(canonical, null, legacyOnly), 'legacy-val', `${aliases[0]} should resolve for ${canonical}`);

    // Canonical SCOPEKEEP_* takes precedence over PERSYST_*
    const both = { [canonical]: 'modern-val', [aliases[0]]: 'legacy-val' };
    assert.equal(getEnv(canonical, null, both), 'modern-val', `${canonical} must override ${aliases[0]}`);

    assert.equal(isEnvEnabled(canonical, { [aliases[0]]: '1' }), true);
    assert.equal(isEnvEnabled(canonical, { [canonical]: '0', [aliases[0]]: '1' }), false);
  }
});

test('#29 src/database.js DB_DIR honors SCOPEKEEP_DIR and PERSYST_DIR', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'scopekeep-dbdir-'));
  const dbUrl = pathToFileURL(join(REPO, 'src', 'database.js')).href;
  try {
    const res1 = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', `import { DB_DIR, closeDatabase } from ${JSON.stringify(dbUrl)}; console.log(DB_DIR); closeDatabase();`],
      {
        encoding: 'utf8',
        env: { ...process.env, NODE_ENV: 'test', SCOPEKEEP_DIR: tmpDir, PERSYST_DIR: join(tmpDir, 'legacy') }
      }
    );
    assert.equal(res1.status, 0, res1.stderr);
    assert.equal(res1.stdout.trim(), tmpDir, 'SCOPEKEEP_DIR must take precedence in src/database.js');

    const legacyDir = join(tmpDir, 'legacy');
    const envWithoutPrimary = { ...process.env, NODE_ENV: 'test', PERSYST_DIR: legacyDir };
    delete envWithoutPrimary.SCOPEKEEP_DIR;
    const res2 = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', `import { DB_DIR, closeDatabase } from ${JSON.stringify(dbUrl)}; console.log(DB_DIR); closeDatabase();`],
      {
        encoding: 'utf8',
        env: envWithoutPrimary
      }
    );
    assert.equal(res2.status, 0, res2.stderr);
    assert.equal(res2.stdout.trim(), legacyDir, 'PERSYST_DIR legacy alias must work in src/database.js');
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
const expectedPinnedSpec = `${pkg.name}@${pkg.version}`;
const expectedExtensionSpec = pkg.name.startsWith('@') ? `${pkg.name}@alpha` : expectedPinnedSpec;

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

  // Default profile is core (8 tools); the live full-profile count must still be documented as opt-in.
  assert.ok(indexHtml.includes('8 Tools'), 'docs/index.html should state the default core profile tool count');
  assert.ok(indexHtml.includes('--profile full'), 'docs/index.html should document the full profile opt-in');
  assert.ok(docsHtml.includes(`All ${toolCount} Registered MCP Tools`), `docs/docs.html should state "All ${toolCount} Registered MCP Tools"`);
  assert.match(docsHtml, /full profile/);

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

test('#29 VS Code extension default package spec is pinned and matches root package.json', () => {
  const extPkg = JSON.parse(readFileSync(join(REPO, 'vscode-extension', 'package.json'), 'utf8'));
  const configuredDefault = extPkg.contributes?.configuration?.properties?.['scopekeep.package']?.default;
  assert.equal(
    configuredDefault,
    expectedExtensionSpec,
    `vscode-extension/package.json scopekeep.package default (${configuredDefault}) must match ${expectedExtensionSpec}`
  );

  const extSource = readFileSync(join(REPO, 'vscode-extension', 'extension.js'), 'utf8');
  assert.doesNotMatch(extSource, /scopekeep@latest/, 'vscode-extension/extension.js must not fall back to scopekeep@latest');
  assert.ok(
    extSource.includes(`"${expectedExtensionSpec}"`),
    `vscode-extension/extension.js fallback must match ${expectedExtensionSpec}`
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

test('#38 canonical SCOPEKEEP_*=0 strictly overrides legacy PERSYST_*=1 across runtime modules', async () => {
  // 1. bin/extract-worker.js: privacy-critical ALLOW_CLOUD_EGRESS
  const { isCloudEgressAllowed } = await import('../bin/extract-worker.js');
  assert.equal(
    isCloudEgressAllowed({ SCOPEKEEP_ALLOW_CLOUD_EGRESS: '0', PERSYST_ALLOW_CLOUD_EGRESS: '1' }),
    false,
    'SCOPEKEEP_ALLOW_CLOUD_EGRESS=0 must block cloud egress even when PERSYST_ALLOW_CLOUD_EGRESS=1'
  );
  assert.equal(
    isCloudEgressAllowed({ PERSYST_ALLOW_CLOUD_EGRESS: '1' }),
    true,
    'Legacy PERSYST_ALLOW_CLOUD_EGRESS=1 alone should still enable cloud egress'
  );
  assert.equal(
    isCloudEgressAllowed({ SCOPEKEEP_ALLOW_CLOUD_EGRESS: '1', PERSYST_ALLOW_CLOUD_EGRESS: '0' }),
    true,
    'SCOPEKEEP_ALLOW_CLOUD_EGRESS=1 must override PERSYST_ALLOW_CLOUD_EGRESS=0'
  );

  // 2. src/attestation.js: SCOPEKEEP_ATTEST_QUERY_TEXT=0 beats PERSYST_ATTEST_QUERY_TEXT=1
  const attUrl = pathToFileURL(join(REPO, 'src', 'attestation.js')).href;
  const dbUrl = pathToFileURL(join(REPO, 'src', 'database.js')).href;
  const tmpDir = mkdtempSync(join(tmpdir(), 'scopekeep-env-prec-'));
  try {
    const attCheck = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { createAttestation } from ${JSON.stringify(attUrl)};
         import { closeDatabase } from ${JSON.stringify(dbUrl)};
         const att = createAttestation('secret query phrase', []);
         console.log(att.query);
         closeDatabase();`
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_ENV: 'test',
          SCOPEKEEP_DIR: tmpDir,
          SCOPEKEEP_ATTEST_QUERY_TEXT: '0',
          PERSYST_ATTEST_QUERY_TEXT: '1'
        }
      }
    );
    assert.equal(attCheck.status, 0, attCheck.stderr);
    assert.match(
      attCheck.stdout.trim(),
      /^sha256:[0-9a-f]{64}$/,
      'SCOPEKEEP_ATTEST_QUERY_TEXT=0 must hash query text even when PERSYST_ATTEST_QUERY_TEXT=1'
    );

    // 3. src/watcher.js: SCOPEKEEP_CAPTURE_ENABLED=0 beats PERSYST_CAPTURE_ENABLED=1
    const watcherUrl = pathToFileURL(join(REPO, 'src', 'watcher.js')).href;
    const watcherCheck = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { startWatcher, stopWatcher } from ${JSON.stringify(watcherUrl)};
         import { closeDatabase } from ${JSON.stringify(dbUrl)};
         startWatcher();
         stopWatcher();
         closeDatabase();`
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_ENV: 'test',
          SCOPEKEEP_DIR: tmpDir,
          SCOPEKEEP_DEBUG: '1',
          SCOPEKEEP_CAPTURE_ENABLED: '0',
          PERSYST_CAPTURE_ENABLED: '1'
        }
      }
    );
    assert.equal(watcherCheck.status, 0, watcherCheck.stderr);
    assert.match(
      watcherCheck.stderr,
      /Capture is disabled; watcher was not started/,
      'SCOPEKEEP_CAPTURE_ENABLED=0 must keep watcher disabled even when PERSYST_CAPTURE_ENABLED=1'
    );

    // 4. Static guard: no boolean `=== '1' || ... === '1'` or `!== '1' && ... !== '1'` alias bypasses remain
    const guardedFiles = [
      'src/tools.js',
      'src/watcher.js',
      'src/embeddings.js',
      'src/attestation.js',
      'bin/extract-worker.js',
      'bin/diagnostics.js'
    ];
    for (const rel of guardedFiles) {
      const src = readFileSync(join(REPO, rel), 'utf8');
      assert.doesNotMatch(
        src,
        /SCOPEKEEP_[A-Z0-9_]+\s*===\s*['"]1['"]\s*\|\|\s*process\.env\.PERSYST_/,
        `${rel} must use isEnvEnabled() instead of || boolean alias comparison`
      );
      assert.doesNotMatch(
        src,
        /SCOPEKEEP_[A-Z0-9_]+\s*!==\s*['"]1['"]\s*&&\s*process\.env\.PERSYST_/,
        `${rel} must use !isEnvEnabled() instead of && boolean alias comparison`
      );
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

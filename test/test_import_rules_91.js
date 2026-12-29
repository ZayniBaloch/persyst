import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  discoverRuleFiles,
  extractRulesFromWorkspace,
  parseRulesMarkdown
} from '../src/rules-importer.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '..');
const INDEX_JS = join(REPO, 'index.js');
const TEMP_RM_OPTS = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };

test('#91 parseRulesMarkdown splits headings/bullets, skips ScopeKeep boilerplate and code blocks', () => {
  const md = `---
description: Cursor payments rules
globs: src/**/*.ts
---
# ScopeKeep Memory Integration
You are integrated with ScopeKeep.
<!-- PERSYST_CONTEXT_START -->
- Decision: Ignore this injected context line
<!-- PERSYST_CONTEXT_END -->

# Engineering Guidelines

## Payments
- Use Stripe Checkout for one-time payments; webhook handler lives in \`src/payments.ts\`.
- Never log raw payment tokens in \`src/payments.ts\`.

\`\`\`bash
npm test
\`\`\`

## Overview
Short
`;
  const rules = parseRulesMarkdown(md, { sourceLabel: 'CLAUDE.md' });
  assert.equal(rules.length, 2, JSON.stringify(rules));
  assert.match(rules[0].content, /Stripe Checkout/);
  assert.match(rules[0].content, /src\/payments\.ts/);
  assert.match(rules[1].content, /Never log raw payment tokens/);
  assert.equal(rules.some(r => /ScopeKeep Memory Integration|injected context|npm test/i.test(r.content)), false);
});

test('#91 discoverRuleFiles & CLI import-rules auto-anchor files, deduplicate, support --dry-run, --scope=global, --from=rules, and init hint', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-import-rules-91-'));
  const home = join(base, 'home');
  const ws = join(base, 'ws');
  mkdirSync(join(ws, 'src'), { recursive: true });
  mkdirSync(join(ws, '.cursor', 'rules'), { recursive: true });
  mkdirSync(join(ws, '.github'), { recursive: true });
  mkdirSync(home, { recursive: true });

  writeFileSync(join(ws, 'src', 'payments.ts'), 'export const provider = "stripe-checkout";\n', 'utf8');
  writeFileSync(join(ws, 'CLAUDE.md'), '# Project Rules\n\n## Payments\n- Decision: Use Stripe Checkout for one-time payments in `src/payments.ts`.\n', 'utf8');
  writeFileSync(join(ws, 'AGENTS.md'), '# Agent Guide\n- Always run `npm test` before opening a pull request for this repo.\n', 'utf8');
  writeFileSync(join(ws, '.cursorrules'), '- Prefer strict TypeScript types over implicit any across backend handlers.\n', 'utf8');
  writeFileSync(join(ws, '.cursor', 'rules', 'api.mdc'), '---\ndescription: API\n---\n- Validate all incoming webhook payloads before dispatching handlers in `src/payments.ts`.\n', 'utf8');
  writeFileSync(join(ws, '.cursor', 'rules', 'scopekeep.mdc'), '# ScopeKeep Memory Integration\n- Ignore ScopeKeep self rule.\n', 'utf8');
  writeFileSync(join(ws, '.github', 'copilot-instructions.md'), '- Keep database migrations backward compatible with zero-downtime rollouts.\n', 'utf8');

  try {
    const discovered = discoverRuleFiles(ws);
    assert.equal(discovered.length, 5, JSON.stringify(discovered));
    assert.equal(discovered.some(f => f.endsWith('scopekeep.mdc')), false);

    const extracted = extractRulesFromWorkspace(ws);
    assert.equal(extracted.rules.length, 5, JSON.stringify(extracted.rules));
    const anchoredRules = extracted.rules.filter(r => r.anchors.some(a => a.path === 'src/payments.ts'));
    assert.equal(anchoredRules.length, 2, 'rules referencing src/payments.ts must auto-attach code anchors');

    const env = {
      ...process.env,
      NODE_ENV: 'production',
      HOME: home,
      USERPROFILE: home,
      SCOPEKEEP_DIR: join(home, '.scopekeep'),
      SCOPEKEEP_WORKSPACE_ROOT: ws,
      SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
      SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1'
    };

    // 1. --dry-run writes nothing
    const dry = spawnSync(process.execPath, [INDEX_JS, 'import-rules', '--dry-run'], { cwd: ws, encoding: 'utf8', timeout: 30000, env });
    assert.equal(dry.status, 0, `${dry.stdout}\n${dry.stderr}`);
    assert.match(dry.stdout, /DRY RUN/);
    assert.match(dry.stdout, /5 imported, 0 skipped, 2 anchored/);

    // 2. Real import via `scopekeep import --from=rules` alias
    const imp = spawnSync(process.execPath, [INDEX_JS, 'import', '--from=rules'], { cwd: ws, encoding: 'utf8', timeout: 30000, env });
    assert.equal(imp.status, 0, `${imp.stdout}\n${imp.stderr}`);
    assert.match(imp.stdout, /5 imported, 0 skipped, 2 anchored/);

    // 3. Re-running deduplicates (0 new imports, 5 skipped)
    const repeat = spawnSync(process.execPath, [INDEX_JS, 'import-rules'], { cwd: ws, encoding: 'utf8', timeout: 30000, env });
    assert.equal(repeat.status, 0, `${repeat.stdout}\n${repeat.stderr}`);
    assert.match(repeat.stdout, /0 imported, 5 skipped/);

    // 4. Verify stored anchor triggers staleness when src/payments.ts changes
    writeFileSync(join(ws, 'src', 'payments.ts'), 'export const provider = "payment-intents";\n', 'utf8');
    const dbUrl = pathToFileURL(join(REPO, 'src', 'database.js')).href;
    const anchorsUrl = pathToFileURL(join(REPO, 'src', 'anchors.js')).href;
    const staleCheck = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import db, { closeDatabase } from ${JSON.stringify(dbUrl)};
      import { annotateStalenessList } from ${JSON.stringify(anchorsUrl)};
      const rows = db.prepare('SELECT id, content, code_anchors FROM memories WHERE valid_until IS NULL').all();
      assert.equal(rows.length, 5);
      const annotated = annotateStalenessList(rows, ${JSON.stringify(ws)});
      const stale = annotated.filter(r => r.stale === true);
      assert.equal(stale.length, 2, 'modified src/payments.ts must mark both anchored rules stale');
      closeDatabase();
    `], { cwd: ws, encoding: 'utf8', timeout: 20000, env });
    assert.equal(staleCheck.status, 0, `${staleCheck.stdout}\n${staleCheck.stderr}`);

    // 5. --scope=global imports into global layer
    const glob = spawnSync(process.execPath, [INDEX_JS, 'import-rules', 'CLAUDE.md', '--scope=global'], { cwd: ws, encoding: 'utf8', timeout: 30000, env });
    assert.equal(glob.status, 0, `${glob.stdout}\n${glob.stderr}`);
    assert.match(glob.stdout, /Imported global:/);

    // 6. scopekeep init mentions `scopekeep import-rules` when existing rule files exist
    const initReal = spawnSync(process.execPath, [INDEX_JS, 'init', '--minimal', '--mcp=vscode'], { cwd: ws, encoding: 'utf8', timeout: 30000, env });
    assert.equal(initReal.status, 0, `${initReal.stdout}\n${initReal.stderr}`);
    assert.match(initReal.stdout, /scopekeep import-rules/);
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#109 import-rules redacts CLI output, deduplicates redacted/unprefixed rules, skips boilerplate sections, and keeps --dry-run side-effect-free', () => {
  // 1. Boilerplate sections (License, Overview) skipped while following durable sections are kept
  const boilerplateMd = `# Project Guide

## License
This software is distributed under the MIT license without any warranty.

## Overview
This page provides a general introduction to the shopping application.

### Background
General overview background that should also be skipped under Overview.

## Security
- Always validate webhook signatures before mutating billing state.
`;
  const parsed = parseRulesMarkdown(boilerplateMd, { sourceLabel: 'CLAUDE.md' });
  assert.equal(parsed.length, 1, `Expected only Security rule, got: ${JSON.stringify(parsed)}`);
  assert.match(parsed[0].content, /validate webhook signatures/i);
  assert.equal(parsed.some(r => /MIT license|shopping application|background/i.test(r.content)), false);

  const base = mkdtempSync(join(tmpdir(), 'scopekeep-import-rules-109-'));
  const home = join(base, 'home');
  const ws = join(base, 'ws');
  const skDir = join(home, '.scopekeep');
  mkdirSync(home, { recursive: true });
  mkdirSync(ws, { recursive: true });

  const fakeAws = 'AKIAIOSFODNN7EXAMPLE';
  const fakePass = 'SuperSecretValue123';
  writeFileSync(
    join(ws, 'CLAUDE.md'),
    `# Rules\n- ${fakeAws} is the legacy deployment access identifier.\n- Staging admin uses password=${fakePass} during local setup.\n\n## License\nThis software is distributed under the MIT license without any warranty.\n`,
    'utf8'
  );
  writeFileSync(
    join(ws, 'AGENTS.md'),
    '# Agent Guide\n- Always run the full automated test suite before opening a pull request.\n',
    'utf8'
  );

  const env = {
    ...process.env,
    NODE_ENV: 'production',
    HOME: home,
    USERPROFILE: home,
    SCOPEKEEP_DIR: skDir,
    SCOPEKEEP_WORKSPACE_ROOT: ws,
    SCOPEKEEP_DISABLE_DB_ENCRYPTION: '0',
    SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1'
  };

  try {
    // 2. First --dry-run creates NOTHING in SCOPEKEEP_DIR and prints zero unredacted secrets
    const dry1 = spawnSync(process.execPath, [INDEX_JS, 'import-rules', '--dry-run'], { cwd: ws, encoding: 'utf8', timeout: 30000, env });
    assert.equal(dry1.status, 0, `${dry1.stdout}\n${dry1.stderr}`);
    assert.equal(existsSync(skDir), false, `--dry-run on fresh workspace must not create ${skDir}`);
    assert.equal(dry1.stdout.includes(fakeAws), false, `dry-run stdout leaked AWS key: ${dry1.stdout}`);
    assert.equal(dry1.stdout.includes(fakePass), false, `dry-run stdout leaked password: ${dry1.stdout}`);
    assert.match(dry1.stdout, /\[REDACTED\]/);
    assert.match(dry1.stdout, /3 imported, 0 skipped/);

    // 3. Real import with --skip-embeddings redacts CLI output and deduplicates on repeat
    const imp1 = spawnSync(process.execPath, [INDEX_JS, 'import-rules', '--skip-embeddings'], { cwd: ws, encoding: 'utf8', timeout: 30000, env });
    assert.equal(imp1.status, 0, `${imp1.stdout}\n${imp1.stderr}`);
    assert.equal(imp1.stdout.includes(fakeAws), false, `import stdout leaked AWS key: ${imp1.stdout}`);
    assert.equal(imp1.stdout.includes(fakePass), false, `import stdout leaked password: ${imp1.stdout}`);
    assert.match(imp1.stdout, /3 imported, 0 skipped/);

    const imp2 = spawnSync(process.execPath, [INDEX_JS, 'import-rules', '--skip-embeddings'], { cwd: ws, encoding: 'utf8', timeout: 30000, env });
    assert.equal(imp2.status, 0, `${imp2.stdout}\n${imp2.stderr}`);
    assert.equal(imp2.stdout.includes(fakeAws), false, `repeat stdout leaked AWS key: ${imp2.stdout}`);
    assert.equal(imp2.stdout.includes(fakePass), false, `repeat stdout leaked password: ${imp2.stdout}`);
    assert.match(imp2.stdout, /0 imported, 3 skipped/);

    // 4. Subsequent --dry-run reports 3 skipped and leaves access_count === 0 & attestations === 0
    const dry2 = spawnSync(process.execPath, [INDEX_JS, 'import-rules', '--dry-run'], { cwd: ws, encoding: 'utf8', timeout: 30000, env });
    assert.equal(dry2.status, 0, `${dry2.stdout}\n${dry2.stderr}`);
    assert.match(dry2.stdout, /0 imported, 3 skipped/);
    assert.equal(dry2.stdout.includes(fakeAws), false, `second dry-run stdout leaked AWS key: ${dry2.stdout}`);

    const dbUrl = pathToFileURL(join(REPO, 'src', 'database.js')).href;
    const dbCheck = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import db, { closeDatabase, insertMemory } from ${JSON.stringify(dbUrl)};
      const rows = db.prepare('SELECT id, content, access_count FROM memories WHERE valid_until IS NULL').all();
      assert.equal(rows.length, 3, 'no duplicate rows should exist');
      for (const r of rows) {
        assert.equal(r.access_count, 0, 'dry-run must not increment access_count');
      }
      let attCount = 0;
      try {
        attCount = db.prepare('SELECT COUNT(*) AS c FROM attestations').get().c;
      } catch (_) {}
      assert.equal(attCount, 0, 'dry-run must not insert attestations');

      // Seed an unprefixed existing memory to test #109 Reproduction B
      insertMemory('Always keep database migrations backward compatible across releases.', 1.0, { source_type: 'manual', source_id: 'test', confidence: 1.0 }, 'shared');
      closeDatabase();
    `], { cwd: ws, encoding: 'utf8', timeout: 20000, env });
    assert.equal(dbCheck.status, 0, `${dbCheck.stdout}\n${dbCheck.stderr}`);

    // 5. Existing memory matching original unprefixed text is skipped even with heading prefix
    writeFileSync(
      join(ws, 'AGENTS.md'),
      '# Agent Guide\n- Always run the full automated test suite before opening a pull request.\n- Always keep database migrations backward compatible across releases.\n',
      'utf8'
    );
    const impUnprefixed = spawnSync(process.execPath, [INDEX_JS, 'import', '--from=rules'], { cwd: ws, encoding: 'utf8', timeout: 30000, env });
    assert.equal(impUnprefixed.status, 0, `${impUnprefixed.stdout}\n${impUnprefixed.stderr}`);
    assert.match(impUnprefixed.stdout, /0 imported, 4 skipped/);

    // 6. --scope=global redacts CLI output and deduplicates on repeat
    const g1 = spawnSync(process.execPath, [INDEX_JS, 'import-rules', 'CLAUDE.md', '--scope=global'], { cwd: ws, encoding: 'utf8', timeout: 30000, env });
    assert.equal(g1.status, 0, `${g1.stdout}\n${g1.stderr}`);
    assert.equal(g1.stdout.includes(fakeAws), false, `global stdout leaked AWS key: ${g1.stdout}`);
    assert.equal(g1.stdout.includes(fakePass), false, `global stdout leaked password: ${g1.stdout}`);
    assert.match(g1.stdout, /2 imported, 0 skipped/);

    const g2 = spawnSync(process.execPath, [INDEX_JS, 'import-rules', 'CLAUDE.md', '--scope=global'], { cwd: ws, encoding: 'utf8', timeout: 30000, env });
    assert.equal(g2.status, 0, `${g2.stdout}\n${g2.stderr}`);
    assert.equal(g2.stdout.includes(fakeAws), false, `global repeat stdout leaked AWS key: ${g2.stdout}`);
    assert.match(g2.stdout, /0 imported, 2 skipped/);
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

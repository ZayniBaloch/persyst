import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

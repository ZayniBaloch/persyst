import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '..');
const INDEX_JS = join(REPO, 'index.js');
const TEMP_RM_OPTS = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };

test('#92 docs/EXPORT_FORMAT.md documents schema_version 1.0 and all contract fields', () => {
  const docPath = join(REPO, 'docs', 'EXPORT_FORMAT.md');
  assert.equal(existsSync(docPath), true);
  const content = readFileSync(docPath, 'utf8');
  for (const field of [
    'schema_version', '1.0', 'id', 'ref', 'scope', 'namespace', 'content',
    'importance', 'valid_from', 'valid_until', 'superseded_by', 'anchors',
    'created_at', 'source_type'
  ]) {
    assert.match(content, new RegExp(field.replace('.', '\\.')));
  }
});

test('#92 JSONL v1.0 export -> import round-trip preserves valid_until, anchors, scope, and legacy compatibility', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-export-v1-92-'));
  const homeA = join(base, 'homeA');
  const wsA = join(base, 'wsA');
  const homeB = join(base, 'homeB');
  const wsB = join(base, 'wsB');
  mkdirSync(join(wsA, 'src'), { recursive: true });
  mkdirSync(homeA, { recursive: true });
  mkdirSync(join(wsB, 'src'), { recursive: true });
  mkdirSync(homeB, { recursive: true });

  writeFileSync(join(wsA, 'src', 'payments.ts'), 'export const provider = "stripe";\n', 'utf8');
  writeFileSync(join(wsB, 'src', 'payments.ts'), 'export const provider = "stripe";\n', 'utf8');

  const envA = {
    ...process.env,
    NODE_ENV: 'production',
    HOME: homeA,
    USERPROFILE: homeA,
    SCOPEKEEP_DIR: join(homeA, '.scopekeep'),
    SCOPEKEEP_WORKSPACE_ROOT: wsA,
    SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
    SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1'
  };
  const envB = {
    ...process.env,
    NODE_ENV: 'production',
    HOME: homeB,
    USERPROFILE: homeB,
    SCOPEKEEP_DIR: join(homeB, '.scopekeep'),
    SCOPEKEEP_WORKSPACE_ROOT: wsB,
    SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
    SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1'
  };

  const dbUrl = pathToFileURL(join(REPO, 'src', 'database.js')).href;
  const anchorsUrl = pathToFileURL(join(REPO, 'src', 'anchors.js')).href;
  const scopesUrl = pathToFileURL(join(REPO, 'src', 'scopes.js')).href;

  try {
    // 1. Seed workspace A with active anchored memory, superseded archived memory, and a global preference.
    const seed = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import db, { insertMemory, closeDatabase } from ${JSON.stringify(dbUrl)};
      import { resolveCodeAnchors } from ${JSON.stringify(anchorsUrl)};
      import { getGlobalStore, closeGlobalStore } from ${JSON.stringify(scopesUrl)};

      const content1 = 'Decision: Use Stripe Checkout for payments in src/payments.ts';
      const anchor1 = resolveCodeAnchors({ content: content1, projectRoot: ${JSON.stringify(wsA)}, scope: 'project' });
      const id1 = insertMemory(content1, 0.9, { source_type: 'manual', source_id: 'cli', confidence: 1.0 }, 'shared', null, 3, anchor1.json);
      const id2 = insertMemory('Decision: Switched from Stripe to Paddle in src/payments.ts', 1.0, { source_type: 'agent', source_id: 'claude', confidence: 0.95 }, 'shared', id1, 3, anchor1.json);
      db.prepare('UPDATE memories SET valid_until = ? WHERE id = ?').run(1735483600000, id1);
      db.prepare('INSERT INTO contradictions (old_memory_id, new_memory_id, resolution_reason) VALUES (?, ?, ?)').run(id1, id2, 'superseded');

      const gs = getGlobalStore({ createIfMissing: true });
      gs.insertMemory('Preference: Always use concise bullet summaries', 0.8, { source_type: 'manual', source_id: 'user', confidence: 1.0 }, 'shared');
      closeGlobalStore();
      closeDatabase();
    `], { cwd: wsA, encoding: 'utf8', timeout: 20000, env: envA });
    assert.equal(seed.status, 0, `${seed.stdout}\n${seed.stderr}`);

    // 2. Export with --scope=all --all
    const exportPath = join(base, 'export-v1.jsonl');
    const exp = spawnSync(process.execPath, [INDEX_JS, 'export', exportPath, '--scope=all', '--all'], {
      cwd: wsA,
      encoding: 'utf8',
      timeout: 20000,
      env: envA
    });
    assert.equal(exp.status, 0, `${exp.stdout}\n${exp.stderr}`);
    assert.match(exp.stdout, /schema v1\.0/);

    const records = readFileSync(exportPath, 'utf8').trim().split('\n').map(l => JSON.parse(l));
    assert.equal(records.length, 3, JSON.stringify(records));
    for (const r of records) {
      assert.equal(r.schema_version, '1.0');
      assert.ok(typeof r.id === 'number');
      assert.match(r.ref, /^(project|global):\d+$/);
      assert.ok(['project', 'global'].includes(r.scope));
      assert.ok(typeof r.importance === 'number');
      assert.ok(Array.isArray(r.anchors));
      assert.ok(typeof r.source_type === 'string');
    }
    const archivedRec = records.find(r => r.valid_until === 1735483600000);
    assert.ok(archivedRec, 'archived record must be exported with valid_until');
    assert.equal(archivedRec.superseded_by, 2);
    assert.equal(archivedRec.anchors.length, 1);
    assert.equal(archivedRec.anchors[0].path, 'src/payments.ts');
    assert.ok(records.some(r => r.scope === 'global' && /concise bullet summaries/.test(r.content)));

    // 3. Dry-run import into fresh workspace B writes nothing
    const dry = spawnSync(process.execPath, [INDEX_JS, 'import', exportPath, '--dry-run', '--skip-embeddings'], {
      cwd: wsB,
      encoding: 'utf8',
      timeout: 20000,
      env: envB
    });
    assert.equal(dry.status, 0, `${dry.stdout}\n${dry.stderr}`);
    assert.match(dry.stdout, /3 would import/);

    // 4. Real import into workspace B preserves valid_until, anchors, and global scope
    const imp = spawnSync(process.execPath, [INDEX_JS, 'import', exportPath, '--skip-embeddings'], {
      cwd: wsB,
      encoding: 'utf8',
      timeout: 20000,
      env: envB
    });
    assert.equal(imp.status, 0, `${imp.stdout}\n${imp.stderr}`);
    assert.match(imp.stdout, /3 imported/);

    const verify = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import db, { closeDatabase } from ${JSON.stringify(dbUrl)};
      import { parseStoredAnchors } from ${JSON.stringify(anchorsUrl)};
      import { getGlobalStore, closeGlobalStore } from ${JSON.stringify(scopesUrl)};

      const projRows = db.prepare('SELECT content, valid_until, code_anchors FROM memories ORDER BY id ASC').all();
      assert.equal(projRows.length, 2, JSON.stringify(projRows));
      const archived = projRows.find(r => r.valid_until === 1735483600000);
      assert.ok(archived, 'imported archived row must preserve valid_until');
      const anchors = parseStoredAnchors(archived.code_anchors);
      assert.equal(anchors.length, 1);
      assert.equal(anchors[0].path, 'src/payments.ts');

      const gs = getGlobalStore({ createIfMissing: false });
      assert.ok(gs, 'global store must exist after importing global record');
      const gRows = gs.db.prepare('SELECT content FROM memories WHERE valid_until IS NULL').all();
      assert.equal(gRows.length, 1);
      assert.match(gRows[0].content, /concise bullet summaries/);
      closeGlobalStore();
      closeDatabase();
    `], { cwd: wsB, encoding: 'utf8', timeout: 20000, env: envB });
    assert.equal(verify.status, 0, `${verify.stdout}\n${verify.stderr}`);

    // 5. Legacy pre-v1 JSONL import still works
    const legacyPath = join(base, 'legacy.jsonl');
    writeFileSync(legacyPath, JSON.stringify({ content: 'Decision: Legacy unversioned record imports cleanly', importance_score: 0.7, namespace: 'shared' }) + '\n', 'utf8');
    const legImp = spawnSync(process.execPath, [INDEX_JS, 'import', legacyPath, '--skip-embeddings'], {
      cwd: wsB,
      encoding: 'utf8',
      timeout: 20000,
      env: envB
    });
    assert.equal(legImp.status, 0, `${legImp.stdout}\n${legImp.stderr}`);
    assert.match(legImp.stdout, /1 imported/);
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

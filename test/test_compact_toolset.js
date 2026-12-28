import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

process.env.NODE_ENV = 'test';

const { registerTools, executeToolInternal, COMPACT_CORE_TOOLS, resolveToolsetMode } = await import('../src/tools.js');
const { getServerInstructions } = await import('../src/server-instructions.js');
const { autoRepoIngest } = await import('../src/repo-ingest.js');
const { updateWorkspaceRules } = await import('../src/rules-updater.js');
const { insertMemory, insertVector, closeDatabase } = await import('../src/database.js');
const { generateEmbedding } = await import('../src/embeddings.js');

function createMockMcpServer() {
  const registered = new Map();
  return {
    registered,
    tool(name, description, schema, annotations, handler) {
      const fn = typeof handler === 'function' ? handler : annotations;
      registered.set(name, { name, description, schema, handler: fn });
    }
  };
}

function parseToolText(res) {
  const raw = res?.content?.[0]?.text || '{}';
  return JSON.parse(raw);
}

test('full mode exposes all 23 tools directly', () => {
  const srv = createMockMcpServer();
  const count = registerTools(srv, { mode: 'full' });
  assert.equal(count, 23);
  assert.equal(srv.registered.size, 23);
  assert.ok(srv.registered.has('search_memories'));
  assert.ok(srv.registered.has('get_memories_as_of'));
  assert.ok(!srv.registered.has('scopekeep_advanced'));
});

test('compact mode exposes 5 core tools + 1 validated router with 100% capability parity', async () => {
  const srv = createMockMcpServer();
  const count = registerTools(srv, { mode: 'compact' });

  assert.equal(count, COMPACT_CORE_TOOLS.size + 1);
  assert.equal(srv.registered.size, 6);
  for (const coreName of COMPACT_CORE_TOOLS) {
    assert.ok(srv.registered.has(coreName), `expected core tool ${coreName}`);
  }
  assert.ok(srv.registered.has('scopekeep_advanced'));
  assert.ok(!srv.registered.has('export_audit_log'));
  assert.ok(!srv.registered.has('get_memories_as_of'));

  // Help action returns full catalog of all 18 advanced tools
  const router = srv.registered.get('scopekeep_advanced').handler;
  const helpRes = parseToolText(await router({ action: 'help', args: {} }));
  assert.equal(helpRes.count, 18);
  assert.ok(helpRes.actions.get_memories_as_of);
  assert.ok(helpRes.actions.update_memory);
  assert.ok(helpRes.actions.get_token_savings);

  // Targeted help returns exact parameter names
  const detailHelp = parseToolText(await router({ action: 'help', args: { action: 'get_memories_as_of' } }));
  assert.equal(detailHelp.action, 'get_memories_as_of');
  assert.ok(detailHelp.params.includes('as_of'));

  // Missing required args produce a clean Zod validation error with expected_params
  const badRes = parseToolText(await router({ action: 'update_memory', args: {} }));
  assert.ok(badRes.error && badRes.error.includes('Invalid args for update_memory'));
  assert.deepEqual(badRes.expected_params, ['id', 'ref', 'scope', 'content', 'agent_id', 'anchors', 'file_paths']);

  // End-to-end write via core tool, then update + time-travel + entity + stats via compact router
  const addCore = srv.registered.get('add_memory').handler;
  const added = parseToolText(await addCore({
    content: 'Decision: Use compact MCP toolset for eager clients',
    importance: 0.95,
    agent_id: 'opencode',
    shared: true
  }));
  assert.equal(added.success, true);
  assert.ok(added.id > 0);

  const updated = parseToolText(await router({
    action: 'update_memory',
    args: { id: added.id, content: 'Decision: Use compact MCP toolset (5 core + 1 router) for OpenCode', agent_id: 'opencode' }
  }));
  assert.equal(updated.success, true);
  assert.ok(updated.id > added.id);

  const recent = parseToolText(await router({ action: 'get_recent_memories', args: {} }));
  assert.ok(recent.count >= 1);

  const asOf = parseToolText(await router({
    action: 'get_memories_as_of',
    args: { as_of: new Date(Date.now() + 5000).toISOString() }
  }));
  assert.ok(asOf.count >= 1);

  const stats = parseToolText(await router({ action: 'get_agent_stats', args: {} }));
  assert.ok(Array.isArray(stats.stats));

  // Internal HTTP gateway helper still executes any of the 23 tools in compact mode
  const internalStats = parseToolText(await executeToolInternal('get_token_savings', {}));
  assert.ok(internalStats.corpus && internalStats.per_query_benchmark);
});

test('server instructions document compact mode accurately and prioritize Active Context', () => {
  const fullInstr = getServerInstructions('full');
  const compactInstr = getServerInstructions('compact');
  assert.ok(fullInstr.includes('Active Context'));
  assert.ok(!fullInstr.includes('scopekeep_advanced'));
  assert.ok(compactInstr.includes('scopekeep_advanced'));
  assert.equal(resolveToolsetMode('compact'), 'compact');
  assert.equal(resolveToolsetMode('full'), 'full');
});

test('repo-ingest filters generic README headings and rules-updater preserves full Rule guidelines', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'scopekeep-quality-'));
  try {
    writeFileSync(
      join(dir, 'README.md'),
      [
        '# My Project',
        '## Requirements',
        '- `git`, `zsh`',
        '## Usage',
        '```bash',
        'npm install',
        '```',
        '## Features',
        '- Local SQLite vector and FTS5 hybrid memory storage with per-workspace isolation',
        '## Shortcuts',
        '- `Ctrl + K` — Open palette'
      ].join('\n'),
      'utf8'
    );
    mkdirSync(join(dir, '.agents'), { recursive: true });
    writeFileSync(
      join(dir, '.agents', 'AGENTS.md'),
      '# Rules\n<!-- PERSYST_CONTEXT_START -->\n<!-- PERSYST_CONTEXT_END -->\n',
      'utf8'
    );

    const ingestRes = await autoRepoIngest(dir);
    assert.equal(ingestRes.success, true);

    const longRule = 'Rule: Never animate transform on #pov-viewer (overflow: auto) or unconditionally replace innerHTML during polling because WebKitGTK 6.0 ScrollingTree can latch or wedge scroll events permanently.';
    const id = insertMemory(longRule, 0.99, { source_type: 'agent', source_id: 'test', confidence: 1.0 }, 'shared');
    insertVector(id, await generateEmbedding(longRule));

    const upd = await updateWorkspaceRules(dir);
    assert.equal(upd.success, true);
    const updatedMd = readFileSync(join(dir, '.agents', 'AGENTS.md'), 'utf8');

    // Full actionable rule must be preserved verbatim (not truncated at 70 chars with "...")
    assert.ok(updatedMd.includes('WebKitGTK 6.0 ScrollingTree can latch or wedge scroll events permanently.'), `Rule was truncated:\n${updatedMd}`);
    // Generic headings must NOT pollute Active Context
    assert.ok(!updatedMd.includes('ARCHITECTURE: Requirements'));
    assert.ok(!updatedMd.includes('ARCHITECTURE: Usage'));
    assert.ok(!updatedMd.includes('ARCHITECTURE: Features'));
    assert.ok(!updatedMd.includes('ARCHITECTURE: Shortcuts'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.after(() => {
  closeDatabase();
});

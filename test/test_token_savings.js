process.env.NODE_ENV = 'test';
import test from 'node:test';
import assert from 'node:assert/strict';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTools } from '../src/tools.js';
import db, { closeDatabase } from '../src/database.js';
import { computeWorkspaceSavings, estimateTokens, runTokenOptimization } from '../src/metrics.js';

const handlers = {};

test.before(() => {
  db.exec('DELETE FROM token_metrics; DELETE FROM attestations; DELETE FROM contradictions; DELETE FROM provenance; DELETE FROM edges; DELETE FROM entities; DELETE FROM memories_vec; DELETE FROM memories; DELETE FROM memories_fts;');
  const server = new McpServer({ name: 'test-roi', version: '1.0.0' });
  const originalTool = server.tool;
  server.tool = (...args) => {
    handlers[args[0]] = args[args.length - 1];
    return originalTool.call(server, ...args);
  };
  registerTools(server, { mode: 'full' });
});

test.after(() => {
  closeDatabase();
});

test('Token Savings & Wire Optimization', async (t) => {
  await t.test('compact search_memories saves significant wire tokens vs verbose while preserving attestation signature', async () => {
    const facts = [
      'Decision: Frontend dashboard migrated from Vue 3 to React 19 with Vite bundler and strict TypeScript checking across all components.',
      'Architecture: Local SQLite database runs in WAL mode with AES-256 SQLCipher encryption and canonical SHA-256 workspace boundary isolation.',
      'Rule: Always validate incoming API payloads using Zod schemas and redact credentials before writing any log or memory entry.',
      'Config: Rate limiter on getUserById enforces 60 requests per minute per authenticated client session with sliding window buckets.',
      'Milestone: Completed 3-mode retrieval evaluation harness comparing FTS5 BM25, sqlite-vec KNN, and Reciprocal Rank Fusion k=60.',
      'Preference: Keep CLI output concise with ANSI color coding and provide a --json flag for automated scripting workflows.'
    ];
    for (const content of facts) {
      await handlers.add_memory({ content, agent_id: 'roi-tester', importance: 0.9 });
    }
    // Repeat one fact to trigger duplicate-prevention tracking
    await handlers.add_memory({ content: facts[0], agent_id: 'roi-tester', importance: 0.9 });

    const compactRes = await handlers.search_memories({ query: 'SQLite encryption workspace', limit: 2, agent_id: 'roi-tester', mode: 'rrf' });
    const verboseRes = await handlers.search_memories({ query: 'SQLite encryption workspace', limit: 2, agent_id: 'roi-tester', mode: 'rrf', verbose: true });

    const compactText = compactRes.content[0].text;
    const verboseText = verboseRes.content[0].text;
    const compactData = JSON.parse(compactText);

    assert.ok(compactData.attestation?.attestation_id, 'compact mode keeps attestation_id');
    assert.ok(compactData.attestation?.signature, 'compact mode keeps Ed25519 signature');
    assert.ok(!compactText.includes('\n  '), 'compact wire output avoids pretty-printed JSON whitespace');
    assert.ok(estimateTokens(compactText) < estimateTokens(verboseText), `compact (${estimateTokens(compactText)}) should use fewer tokens than verbose (${estimateTokens(verboseText)})`);
    assert.ok(compactData.token_savings?.wire_saved > 0, 'records positive wire savings');
  });

  await t.test('get_optimized_context eliminates duplicate memory content copies on the wire', async () => {
    const compactRes = await handlers.get_optimized_context({ query: 'SQLite encryption', max_tokens: 1500, agent_id: 'roi-tester' });
    const verboseRes = await handlers.get_optimized_context({ query: 'SQLite encryption', max_tokens: 1500, agent_id: 'roi-tester', verbose: true });

    const compactData = JSON.parse(compactRes.content[0].text);
    assert.ok(compactData.context.includes('[Memories]'));
    assert.ok(Array.isArray(compactData.memories) && compactData.memories.length > 0);
    assert.equal(compactData.memories[0].content, undefined, 'lean memories index omits duplicate full content');
    assert.ok(compactRes.content[0].text.length < verboseRes.content[0].text.length, 'compact context pack is smaller than verbose');
  });

  await t.test('get_token_savings and optimize_token_budget return auditable workspace ROI', async () => {
    const roiRes = await handlers.get_token_savings({});
    const roi = JSON.parse(roiRes.content[0].text);

    assert.equal(roi.corpus.active_memories, 6);
    assert.ok(roi.retrieval.total_tracked_calls >= 4, 'tracked calls logged in SQLite token_metrics');
    assert.ok(roi.retrieval.duplicates_avoided >= 1, 'tracked prevented duplicate write');
    assert.ok(roi.per_query_benchmark.wire_savings_pct > 25, `expected >25% wire cut, got ${roi.per_query_benchmark.wire_savings_pct}%`);

    const optRes = await runTokenOptimization();
    assert.equal(optRes.ok, true);
    assert.equal(optRes.summaries_scanned, 6);
    const after = computeWorkspaceSavings();
    assert.ok(after.corpus.compressed_corpus_tokens <= after.corpus.raw_active_tokens);
  });
});

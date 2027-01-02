#!/usr/bin/env node

import assert from 'node:assert/strict';
import test from 'node:test';
import db, { getMemoryById } from '../src/database.js';
import { registerTools } from '../src/tools.js';
import { searchHybrid, searchRRF, getOptimizedContext } from '../src/search.js';
import { searchCache } from '../src/cache.js';

function resetDb() {
  db.exec(`
    DELETE FROM contradictions;
    DELETE FROM provenance;
    DELETE FROM agent_stats;
    DELETE FROM attestations;
    DELETE FROM edges;
    DELETE FROM entities;
    DELETE FROM memories_vec;
    DELETE FROM memories;
    DELETE FROM memories_fts;
  `);
  searchCache.invalidate();
}

function makeHandlers() {
  const handlers = {};
  registerTools({
    tool: (name, ...rest) => {
      handlers[name] = rest[rest.length - 1];
    }
  });
  return handlers;
}

const QUERIES = ['payments', 'payment provider', 'what do we use for billing'];

test('#126 superseded/pending decision ranks below newer decision across all queries (same-agent)', async () => {
  resetDb();
  const handlers = makeHandlers();

  const m1 = JSON.parse((await handlers.add_memory({
    content: 'We use Stripe for payments.',
    agent_id: 'cursor',
    importance: 0.9
  })).content[0].text);

  const m2 = JSON.parse((await handlers.add_memory({
    content: 'We switched from Stripe to Paddle for payments.',
    agent_id: 'cursor',
    importance: 0.9
  })).content[0].text);

  assert.ok(
    m2.contradictions_detected?.some(c => c.existing_memory_id === m1.id && c.status === 'pending_review'),
    `Expected pending_review contradiction, got: ${JSON.stringify(m2)}`
  );
  // #104 preservation: default review mode must NOT auto-close valid_until
  assert.equal(getMemoryById(m1.id).valid_until, null, 'review mode must keep valid_until NULL');

  for (const query of QUERIES) {
    // Default compact search_memories
    const compact = JSON.parse((await handlers.search_memories({ query, limit: 5 })).content[0].text);
    assert.ok(compact.results.length >= 2, `query "${query}" should return both decisions, got: ${JSON.stringify(compact.results)}`);
    assert.equal(compact.results[0].id, m2.id, `query "${query}" compact #1 must be Paddle, got: ${JSON.stringify(compact.results)}`);
    assert.match(compact.results[0].content, /Paddle/);

    const older = compact.results.find(r => r.id === m1.id);
    assert.ok(older, `query "${query}" must still return older Stripe memory`);
    assert.equal(older.supersession_status, 'pending_review');
    assert.equal(older.pending_review, true);
    assert.equal(older.superseded_by, m2.id);
    assert.equal(older.superseded_by_ref, `project:${m2.id}`);
    assert.ok(compact.results[0].score > older.score, `Paddle score (${compact.results[0].score}) must exceed Stripe score (${older.score}) for "${query}"`);

    // Verbose search_memories
    const verbose = JSON.parse((await handlers.search_memories({ query, limit: 5, verbose: true })).content[0].text);
    assert.equal(verbose.results[0].id, m2.id, `query "${query}" verbose #1 must be Paddle`);
    const olderVerbose = verbose.results.find(r => r.id === m1.id);
    assert.ok(olderVerbose && olderVerbose.supersession_status === 'pending_review');

    // RRF search
    const rrf = await searchRRF(query, 5, { skipAttestation: true });
    assert.equal(rrf[0].id, m2.id, `query "${query}" RRF #1 must be Paddle`);
    const olderRrf = rrf.find(r => r.id === m1.id);
    assert.ok(olderRrf && olderRrf.supersession_status === 'pending_review');
  }

  // get_optimized_context ranks Paddle first and labels Stripe if included
  const ctx = await getOptimizedContext('payments', 1500, 'cursor');
  assert.ok(ctx.memories.length >= 1);
  assert.equal(ctx.memories[0].id, m2.id, 'getOptimizedContext must rank Paddle first');
});

test('#126 superseded/pending decision ranks below newer decision across all queries (cross-agent)', async () => {
  resetDb();
  const handlers = makeHandlers();

  const m1 = JSON.parse((await handlers.add_memory({
    content: 'We use Stripe for payments.',
    agent_id: 'agent-alpha',
    importance: 0.9
  })).content[0].text);

  const m2 = JSON.parse((await handlers.add_memory({
    content: 'We switched from Stripe to Paddle for payments.',
    agent_id: 'agent-beta',
    importance: 0.9
  })).content[0].text);

  assert.ok(
    m2.contradictions_detected?.some(c => c.existing_memory_id === m1.id && c.status === 'pending_review'),
    `Expected pending_review contradiction in cross-agent case, got: ${JSON.stringify(m2)}`
  );
  assert.equal(getMemoryById(m1.id).valid_until, null);

  for (const query of QUERIES) {
    const res = JSON.parse((await handlers.search_memories({ query, limit: 5 })).content[0].text);
    assert.ok(res.results.length >= 2, `cross-agent query "${query}" should return both decisions`);
    assert.equal(res.results[0].id, m2.id, `cross-agent query "${query}" #1 must be Paddle`);
    const older = res.results.find(r => r.id === m1.id);
    assert.ok(older, `cross-agent query "${query}" must keep Stripe retrievable`);
    assert.equal(older.supersession_status, 'pending_review');
    assert.equal(older.pending_review, true);
    assert.equal(older.superseded_by, m2.id);
  }
});

test('#126 chained supersession promotes latest decision and deleting replacement restores original', async () => {
  resetDb();
  const handlers = makeHandlers();

  const m1 = JSON.parse((await handlers.add_memory({
    content: 'We use Stripe for payments.',
    agent_id: 'agent-a'
  })).content[0].text);

  const m2 = JSON.parse((await handlers.add_memory({
    content: 'We switched from Stripe to Paddle for payments.',
    agent_id: 'agent-a'
  })).content[0].text);

  const m3 = JSON.parse((await handlers.add_memory({
    content: 'We switched from Paddle to Adyen for payments.',
    agent_id: 'agent-b'
  })).content[0].text);

  const res = JSON.parse((await handlers.search_memories({ query: 'payments', limit: 5 })).content[0].text);
  assert.equal(res.results[0].id, m3.id, 'Latest decision (Adyen) must rank #1 in chain');
  const firstOld = res.results.find(r => r.id === m1.id);
  assert.ok(firstOld && firstOld.superseded_by === m3.id && firstOld.pending_review === true);

  // Deleting m3 and m2 restores m1 to clean active state without stale supersession labels
  await handlers.delete_memory({ id: m3.id });
  await handlers.delete_memory({ id: m2.id });
  const restored = await searchHybrid('payments', 5, null, null, null, true);
  assert.equal(restored.length, 1);
  assert.equal(restored[0].id, m1.id);
  assert.equal(restored[0].supersession_status, undefined);
  assert.equal(restored[0].pending_review, undefined);
});

test('#126 private reversal by another agent does not leak or demote shared memory for unprivileged caller', async () => {
  resetDb();
  const handlers = makeHandlers();

  const shared = JSON.parse((await handlers.add_memory({
    content: 'We use Stripe for payments.',
    agent_id: 'agent-a',
    shared: true
  })).content[0].text);

  const priv = JSON.parse((await handlers.add_memory({
    content: 'We switched from Stripe to Paddle for payments.',
    agent_id: 'agent-secret',
    shared: false
  })).content[0].text);

  // Unprivileged agent-c must NOT see agent-secret's private reversal and must NOT have shared demoted
  const resC = JSON.parse((await handlers.search_memories({ query: 'payments', limit: 5, agent_id: 'agent-c' })).content[0].text);
  assert.equal(resC.results.length, 1);
  assert.equal(resC.results[0].id, shared.id);
  assert.equal(resC.results[0].supersession_status, undefined);

  // agent-secret DOES see its own private reversal ranked #1
  const resSecret = JSON.parse((await handlers.search_memories({ query: 'payments', limit: 5, agent_id: 'agent-secret' })).content[0].text);
  assert.equal(resSecret.results[0].id, priv.id);
  const oldForSecret = resSecret.results.find(r => r.id === shared.id);
  assert.ok(oldForSecret && oldForSecret.supersession_status === 'pending_review');
});

test('#126 auto_supersede: true ranks Paddle #1 across all queries and preserves Stripe in get_memory_history', async () => {
  resetDb();
  const handlers = makeHandlers();

  const m1 = JSON.parse((await handlers.add_memory({
    content: 'We use Stripe for payments.',
    agent_id: 'cursor',
    importance: 0.9
  })).content[0].text);

  const m2 = JSON.parse((await handlers.add_memory({
    content: 'We switched from Stripe to Paddle for payments.',
    agent_id: 'cursor',
    importance: 0.9,
    auto_supersede: true
  })).content[0].text);

  assert.ok(m2.contradictions_detected?.some(c => c.existing_memory_id === m1.id && c.status === 'superseded'));

  for (const query of QUERIES) {
    const res = JSON.parse((await handlers.search_memories({ query, limit: 5 })).content[0].text);
    assert.ok(res.results.length >= 1, `auto_supersede query "${query}" must return Paddle`);
    assert.equal(res.results[0].id, m2.id, `auto_supersede query "${query}" #1 must be Paddle`);
  }

  const hist = JSON.parse((await handlers.get_memory_history({ query: String(m2.id) })).content[0].text);
  const chain = hist.histories?.[String(m2.id)] || [];
  const archivedOld = chain.find(h => h.id === m1.id);
  assert.ok(archivedOld, `Expected Stripe in get_memory_history, got: ${JSON.stringify(hist)}`);
  assert.ok(archivedOld.valid_until != null, 'auto_supersede must close valid_until on archived Stripe memory');
});

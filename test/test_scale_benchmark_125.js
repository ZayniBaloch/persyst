#!/usr/bin/env node

import assert from 'node:assert/strict';
import test from 'node:test';
import { runScaleBenchmark } from '../scripts/benchmark-scale.js';

test('#125 repeatable scale benchmark: seed 500 (single + batch), cold/warm search p50/p95, 10 concurrent writers, governance intact', async () => {
  // CI runners (esp. Windows) have a 10m job budget; manual benchmark stays 500.
  const seedCount = process.env.CI ? 300 : 500;
  const report = await runScaleBenchmark({
    seedCount,
    searchQueries: 25,
    concurrentWriters: 10,
    encrypted: true
  });

  // Governance invariants must remain 100% intact at scale
  assert.equal(report.governance.secret_redacted, true, 'secret redaction must stay active at scale');
  assert.equal(report.governance.reversal_flagged, true, 'Stripe -> Paddle reversal must stay flagged at scale');

  // Correctness of batch + concurrent writers
  assert.equal(report.first_run.seed_batch_stored, seedCount, 'all batched memories must be stored');
  assert.equal(report.first_run.concurrent_writers_succeeded, 10, 'all 10 concurrent writers must succeed');

  // Separate first-run and warm numbers are reported
  assert.ok(Number.isFinite(report.first_run.search_cold_p50_ms) && report.first_run.search_cold_p50_ms >= 0);
  assert.ok(Number.isFinite(report.first_run.search_cold_p95_ms) && report.first_run.search_cold_p95_ms >= 0);
  assert.ok(Number.isFinite(report.warm.search_warm_p50_ms) && report.warm.search_warm_p50_ms >= 0);
  assert.ok(Number.isFinite(report.warm.search_warm_p95_ms) && report.warm.search_warm_p95_ms >= 0);

  // Material regression guards (accounts for slower shared Windows CI runners
  // while remaining well below the alpha.4 65.9s seed-500 / 130ms search / 8.1s concurrent baseline)
  const batchBudgetMs = process.platform === 'win32' ? 35000 : 20000;
  const singleBudgetMs = process.platform === 'win32' ? 90000 : 45000;
  assert.ok(
    report.first_run.seed_batch_ms < batchBudgetMs,
    `seed 500 batch took ${report.first_run.seed_batch_ms}ms (expected <${batchBudgetMs}ms)`
  );
  assert.ok(
    report.first_run.seed_single_ms < singleBudgetMs,
    `seed 500 single took ${report.first_run.seed_single_ms}ms (expected <${singleBudgetMs}ms)`
  );
  assert.ok(
    report.first_run.seed_batch_ms < report.first_run.seed_single_ms,
    `batch seed (${report.first_run.seed_batch_ms}ms) must be faster than single add_memory (${report.first_run.seed_single_ms}ms)`
  );
  assert.ok(
    report.warm.search_warm_p50_ms <= Math.max(report.first_run.search_cold_p50_ms, 25),
    `warm search p50 (${report.warm.search_warm_p50_ms}ms) should be fast relative to cold (${report.first_run.search_cold_p50_ms}ms)`
  );
});

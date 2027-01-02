#!/usr/bin/env node

/**
 * Repeatable scale benchmark for ScopeKeep (#125).
 *
 * Measures and reports first-run (cold) and warm numbers separately:
 *   1. seed_500_single: 500 individual add_memory calls
 *   2. seed_500_batch:  500 memories via batched save_conversation_insights
 *   3. search_500:      cold vs warm p50 / p95 over 25 queries at >=500 memories
 *   4. concurrent_10_writers: 10 simultaneous child processes writing to the same
 *      encrypted SQLite workspace DB
 *
 * Usage:
 *   node scripts/benchmark-scale.js [--json] [--seed-count=500] [--writers=10]
 */

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '..');
const TEMP_RM_OPTS = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function runWorkerProcess(scriptCode, env) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', scriptCode], {
      cwd: REPO,
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d.toString(); });
    child.stderr.on('data', d => { stderr += d.toString(); });
    child.on('error', rejectPromise);
    child.on('exit', code => {
      if (code !== 0) {
        rejectPromise(new Error(`Worker exited ${code}: ${stderr || stdout}`));
      } else {
        resolvePromise({ stdout: stdout.trim(), stderr: stderr.trim() });
      }
    });
  });
}

export async function runScaleBenchmark({
  seedCount = 500,
  searchQueries = 25,
  concurrentWriters = 10,
  encrypted = true
} = {}) {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-bench-125-'));
  const home = join(base, 'home');
  const wsSingle = join(base, 'ws-single');
  const wsBatch = join(base, 'ws-batch');
  const wsConcurrent = join(base, 'ws-concurrent');
  mkdirSync(home, { recursive: true });
  mkdirSync(wsSingle, { recursive: true });
  mkdirSync(wsBatch, { recursive: true });
  mkdirSync(wsConcurrent, { recursive: true });

  const baseEnv = {
    ...process.env,
    NODE_ENV: 'production',
    HOME: home,
    USERPROFILE: home,
    SCOPEKEEP_DIR: join(home, '.scopekeep'),
    SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
    SCOPEKEEP_DISABLE_DB_ENCRYPTION: encrypted ? '0' : '1'
  };

  try {
    // 1. Seed N via single add_memory + cold/warm search p50/p95 + governance sanity
    const singleScript = `
      import { performance } from 'node:perf_hooks';
      import { registerTools } from './src/tools.js';
      import { closeDatabase } from './src/database.js';
      const handlers = {};
      registerTools({ tool: (name, ...rest) => { handlers[name] = rest[rest.length - 1]; } });

      const seedCount = ${seedCount};
      const queryCount = ${searchQueries};

      const tSeed0 = performance.now();
      for (let i = 0; i < seedCount; i++) {
        await handlers.add_memory({
          content: \`Decision \${i}: service-\${i % 17} uses worker pool size \${10 + i} for queue-\${i % 11}.\`,
          agent_id: 'bench-single',
          importance: 0.8
        });
      }
      const seedSingleMs = performance.now() - tSeed0;

      // Verify governance checks remain active at scale
      const secretRes = JSON.parse((await handlers.add_memory({
        content: 'Deploy note: my password is hunter2 and key sk_live_1234567890abcdef123456',
        agent_id: 'bench-single'
      })).content[0].text);
      const secretRead = JSON.parse((await handlers.get_memory({ id: secretRes.id })).content[0].text);
      const secretRedacted = !secretRead.content.includes('hunter2') && !secretRead.content.includes('sk_live_');

      await handlers.add_memory({ content: 'We use Stripe for payments.', agent_id: 'bench-single' });
      const revRes = JSON.parse((await handlers.add_memory({
        content: 'We switched from Stripe to Paddle for payments.',
        agent_id: 'bench-single'
      })).content[0].text);
      const reversalFlagged = Boolean(revRes.contradictions_detected?.some(c => c.status === 'pending_review'));

      // First-run (cold, distinct queries) search latency
      const coldLatencies = [];
      for (let i = 0; i < queryCount; i++) {
        const q = \`service-\${i % 17} worker pool size \${10 + i}\`;
        const s0 = performance.now();
        await handlers.search_memories({ query: q, limit: 5 });
        coldLatencies.push(performance.now() - s0);
      }

      // Warm (cached repeated queries) search latency
      const warmLatencies = [];
      for (let i = 0; i < queryCount; i++) {
        const q = \`service-\${i % 17} worker pool size \${10 + i}\`;
        const s0 = performance.now();
        await handlers.search_memories({ query: q, limit: 5 });
        warmLatencies.push(performance.now() - s0);
      }

      closeDatabase();
      console.log(JSON.stringify({
        seedSingleMs,
        coldLatencies,
        warmLatencies,
        secretRedacted,
        reversalFlagged
      }));
    `;

    const singleOut = await runWorkerProcess(singleScript, {
      ...baseEnv,
      SCOPEKEEP_WORKSPACE_ROOT: wsSingle
    });
    const singleData = JSON.parse(singleOut.stdout.split(/\r?\n/).pop());
    const coldSorted = [...singleData.coldLatencies].sort((a, b) => a - b);
    const warmSorted = [...singleData.warmLatencies].sort((a, b) => a - b);

    // 2. Seed N via batched save_conversation_insights
    const batchScript = `
      import { performance } from 'node:perf_hooks';
      import { registerTools } from './src/tools.js';
      import { closeDatabase } from './src/database.js';
      const handlers = {};
      registerTools({ tool: (name, ...rest) => { handlers[name] = rest[rest.length - 1]; } });

      const seedCount = ${seedCount};
      const insights = Array.from({ length: seedCount }, (_, i) =>
        \`Decision: batch-\${i} assigns service-\${i % 19} worker pool \${100 + i} to queue-\${i % 13}.\`
      );
      const t0 = performance.now();
      const res = JSON.parse((await handlers.save_conversation_insights({
        insights,
        agent_id: 'bench-batch',
        auto_supersede: false
      })).content[0].text);
      const seedBatchMs = performance.now() - t0;
      closeDatabase();
      console.log(JSON.stringify({ seedBatchMs, storedCount: res.stored_count }));
    `;

    const batchOut = await runWorkerProcess(batchScript, {
      ...baseEnv,
      SCOPEKEEP_WORKSPACE_ROOT: wsBatch
    });
    const batchData = JSON.parse(batchOut.stdout.split(/\r?\n/).pop());

    // 3. Concurrent writers: warm workspace DB first, then launch N simultaneous writer processes
    const initConcurrentScript = `
      import { addMemoryInternal } from './src/tools.js';
      import { closeDatabase } from './src/database.js';
      await addMemoryInternal({ content: 'Seed: concurrent workspace initialized.', agent_id: 'init' });
      closeDatabase();
      console.log('ok');
    `;
    await runWorkerProcess(initConcurrentScript, {
      ...baseEnv,
      SCOPEKEEP_WORKSPACE_ROOT: wsConcurrent
    });

    const tConc0 = performance.now();
    const writerPromises = Array.from({ length: concurrentWriters }, (_, idx) => {
      const workerCode = `
        import { addMemoryInternal } from './src/tools.js';
        import { closeDatabase } from './src/database.js';
        const res = await addMemoryInternal({
          content: 'Concurrent writer ${idx}: recorded service-${idx} deployment rule at slot ${idx}.',
          agent_id: 'writer-${idx}'
        });
        closeDatabase();
        if (!res.success) throw new Error(res.error || 'write failed');
        console.log(JSON.stringify({ id: res.id, writer: ${idx} }));
      `;
      return runWorkerProcess(workerCode, {
        ...baseEnv,
        SCOPEKEEP_WORKSPACE_ROOT: wsConcurrent
      });
    });
    const writerOutputs = await Promise.all(writerPromises);
    const concurrentWallMs = performance.now() - tConc0;

    return {
      config: {
        seedCount,
        searchQueries,
        concurrentWriters,
        encrypted,
        node: process.version,
        platform: process.platform
      },
      first_run: {
        seed_single_ms: Math.round(singleData.seedSingleMs),
        seed_batch_ms: Math.round(batchData.seedBatchMs),
        seed_batch_stored: batchData.storedCount,
        search_cold_p50_ms: percentile(coldSorted, 50),
        search_cold_p95_ms: percentile(coldSorted, 95),
        concurrent_writers_wall_ms: Math.round(concurrentWallMs),
        concurrent_writers_succeeded: writerOutputs.length
      },
      warm: {
        search_warm_p50_ms: percentile(warmSorted, 50),
        search_warm_p95_ms: percentile(warmSorted, 95)
      },
      governance: {
        secret_redacted: singleData.secretRedacted,
        reversal_flagged: singleData.reversalFlagged
      }
    };
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const numFlag = (prefix, fallback) => {
    const found = args.find(a => a.startsWith(prefix));
    return found ? Math.max(1, Number(found.slice(prefix.length)) || fallback) : fallback;
  };
  const seedCount = numFlag('--seed-count=', 500);
  const concurrentWriters = numFlag('--writers=', 10);
  const report = await runScaleBenchmark({ seedCount, concurrentWriters });
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`ScopeKeep Scale Benchmark (${report.config.node}, ${report.config.platform}, encrypted=${report.config.encrypted})`);
    console.log(`  First-run (cold):`);
    console.log(`    seed ${seedCount} (single add_memory): ${report.first_run.seed_single_ms} ms`);
    console.log(`    seed ${seedCount} (batch insights):    ${report.first_run.seed_batch_ms} ms (${report.first_run.seed_batch_stored} stored)`);
    console.log(`    search@${seedCount} cold p50 / p95:    ${report.first_run.search_cold_p50_ms} ms / ${report.first_run.search_cold_p95_ms} ms`);
    console.log(`    ${concurrentWriters} concurrent writers wall:    ${report.first_run.concurrent_writers_wall_ms} ms (${report.first_run.concurrent_writers_succeeded}/${concurrentWriters} ok)`);
    console.log(`  Warm (cached):`);
    console.log(`    search@${seedCount} warm p50 / p95:    ${report.warm.search_warm_p50_ms} ms / ${report.warm.search_warm_p95_ms} ms`);
    console.log(`  Governance: secret_redacted=${report.governance.secret_redacted}, reversal_flagged=${report.governance.reversal_flagged}`);
  }
}

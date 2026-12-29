#!/usr/bin/env node

/**
 * savings.js — ScopeKeep / Persyst Terminal Token Savings & ROI CLI
 *
 * Usage:
 *   scopekeep savings              Show full honest token savings & ROI dashboard
 *   scopekeep roi                  Alias for savings
 *   scopekeep savings --optimize   Compact verbose summaries & AGENTS.md rules, then report delta
 *   scopekeep savings --json       Output machine-readable JSON
 */

import { closeDatabase, WORKSPACE_ROOT } from '../src/database.js';
import { computeWorkspaceSavings, runTokenOptimization } from '../src/metrics.js';
import { shouldUseColor } from '../src/cli-ux.js';

const COLOR_ON = shouldUseColor();
const C = COLOR_ON ? {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  cyan: '\x1b[36m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m'
} : {
  reset: '', bold: '', dim: '', green: '', cyan: '', yellow: '', red: '', magenta: ''
};

function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function fmtUsd(v) {
  const n = Number(v || 0);
  if (n === 0) return '$0.0000';
  return n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(3)}`;
}

function bar(pct, width = 22) {
  const clamped = Math.max(0, Math.min(100, Number(pct || 0)));
  const filled = Math.round((clamped / 100) * width);
  return `${'█'.repeat(filled)}${'░'.repeat(width - filled)}`;
}

export async function runSavings(args = process.argv.slice(3)) {
  const asJson = args.includes('--json');
  const doOptimize = args.includes('--optimize') || args.includes('-o');

  try {
    let optReport = null;
    if (doOptimize) {
      optReport = await runTokenOptimization({ workspaceRoot: WORKSPACE_ROOT });
    }
    const r = optReport ? optReport.after : computeWorkspaceSavings({ workspaceRoot: WORKSPACE_ROOT });

    if (asJson) {
      console.log(JSON.stringify(optReport ? { optimization: optReport, report: r } : r, null, 2));
      return r;
    }

    const verdictColor =
      r.verdict === 'STRONG_SAVING' ? C.green :
      r.verdict === 'MODEST_SAVING' ? C.yellow :
      r.verdict === 'OVERHEAD' ? C.red : C.dim;

    console.log('');
    console.log(`${C.bold}${C.cyan}  Persyst / ScopeKeep — Token Savings & ROI Report${C.reset}`);
    console.log(`${C.dim}  ═══════════════════════════════════════════════════════════${C.reset}`);
    console.log(`  Workspace : ${C.bold}${r.workspace_id}${C.reset}  ${C.dim}(${r.workspace_root})${C.reset}`);
    console.log(`  Verdict   : ${verdictColor}${C.bold}${r.verdict_label}${C.reset}`);

    if (optReport) {
      console.log('');
      console.log(`${C.bold}${C.green}  ⚡ Optimization Applied${C.reset}`);
      console.log(`     Summaries compressed : ${optReport.summaries_updated}/${optReport.summaries_scanned} (${fmtNum(optReport.summary_tokens_trimmed)} tokens trimmed)`);
      console.log(`     Rules files updated  : ${optReport.rules_updated_files} (${fmtNum(optReport.rules_tokens_before)} → ${fmtNum(optReport.rules_tokens_after)} tok/turn, -${fmtNum(optReport.rules_tokens_saved_per_turn)} tok/turn)`);
    }

    console.log('');
    console.log(`${C.bold}  1. Workspace Knowledge Corpus${C.reset}`);
    console.log(`     Active memories      : ${fmtNum(r.corpus.active_memories)}  (${fmtNum(r.corpus.raw_active_tokens)} raw tokens)`);
    console.log(`     Archived / stale     : ${fmtNum(r.corpus.archived_memories)}  (${fmtNum(r.corpus.archived_stale_tokens)} stale tokens blocked · ${r.corpus.contradictions_resolved} supersessions)`);
    console.log(`     Compressed summaries : ${fmtNum(r.corpus.compressed_corpus_tokens)} tokens  (${C.green}-${r.corpus.summary_compression_pct}%${C.reset} vs raw)`);

    console.log('');
    console.log(`${C.bold}  2. Per-Query Token Efficiency (Top-${r.per_query_benchmark.sample_hits} Recall)${C.reset}`);
    console.log(`     Full corpus dump     : ${fmtNum(r.per_query_benchmark.full_corpus_tokens)} tok`);
    console.log(`     Legacy verbose wire  : ${fmtNum(r.per_query_benchmark.legacy_verbose_wire_tokens)} tok`);
    console.log(`     Compact Persyst wire : ${C.green}${fmtNum(r.per_query_benchmark.optimized_compact_wire_tokens)} tok${C.reset}  (wire cut: ${C.green}-${r.per_query_benchmark.wire_savings_pct}%${C.reset}, -${fmtNum(r.per_query_benchmark.wire_saved_tokens)} tok/call)`);
    console.log(`     Selective reduction  : ${C.green}${bar(r.per_query_benchmark.selective_savings_pct)}${C.reset} ${C.bold}${r.per_query_benchmark.selective_savings_pct}%${C.reset} (-${fmtNum(r.per_query_benchmark.selective_saved_tokens)} tok/query)`);

    console.log('');
    console.log(`${C.bold}  3. Cumulative Measured Savings (${fmtNum(r.retrieval.total_calls)} total calls)${C.reset}`);
    console.log(`     Live tracked calls   : ${fmtNum(r.retrieval.total_tracked_calls)} calls  | saved ${C.green}${fmtNum(r.retrieval.live_saved_tokens)} tok${C.reset} (wire saved: ${fmtNum(r.retrieval.live_wire_saved_tokens)} tok)`);
    console.log(`     Historical attested  : ${fmtNum(r.retrieval.historical_attested_calls)} calls  | est. saved ${fmtNum(r.retrieval.historical_saved_tokens)} tok`);
    console.log(`     Total tokens saved   : ${C.green}${C.bold}${fmtNum(r.retrieval.combined_saved_tokens)} tokens${C.reset} (${r.retrieval.combined_savings_pct}% avg reduction)`);
    console.log(`     Duplicates avoided   : ${fmtNum(r.retrieval.duplicates_avoided)}  |  Stale filter events: ${fmtNum(r.retrieval.stale_filtered_events)}`);
    console.log(`     Est. API cost saved  : Sonnet ${C.green}${fmtUsd(r.cost_saved_usd.claude_sonnet)}${C.reset} · Opus ${C.green}${fmtUsd(r.cost_saved_usd.claude_opus)}${C.reset} · GPT-4o ${C.green}${fmtUsd(r.cost_saved_usd.gpt4o)}${C.reset}`);

    console.log('');
    console.log(`${C.bold}  4. Active Rules Injection (Every Turn System Prompt)${C.reset}`);
    if (r.rules_context.found) {
      const ruleCol = r.rules_context.injected_tokens <= 800 ? C.green : C.yellow;
      console.log(`     Active context block : ${ruleCol}${fmtNum(r.rules_context.injected_tokens)} tok/turn${C.reset} vs ${fmtNum(r.corpus.total_corpus_tokens)} tok full corpus (${C.green}-${r.rules_context.savings_pct}%${C.reset})`);
      console.log(`     Projected 50-turn ROI: ~${C.cyan}${fmtNum(r.rules_context.projected_50_turn_session_saved)} tokens saved${C.reset} per coding session`);
    } else {
      console.log(`     ${C.dim}No AGENTS.md / .cursorrules Persyst block found in workspace.${C.reset}`);
    }

    if (r.retrieval.by_tool.length > 0) {
      console.log('');
      console.log(`${C.bold}  5. Breakdown by Tool${C.reset}`);
      for (const row of r.retrieval.by_tool) {
        console.log(`     ${row.tool.padEnd(24)} ${String(row.calls).padStart(4)} calls | deliv ${fmtNum(row.delivered_tokens).padStart(7)} | saved ${C.green}${fmtNum(row.saved_tokens).padStart(8)}${C.reset} (${row.savings_pct}%)`);
      }
    }

    console.log('');
    console.log(`${C.bold}  Recommendations${C.reset}`);
    for (const rec of r.recommendations) {
      console.log(`     • ${rec}`);
    }
    if (!doOptimize && (r.corpus.verbose_summaries > 0 || r.rules_context.injected_tokens > 800)) {
      console.log(`     ${C.cyan}→ Run \`scopekeep savings --optimize\` to compress summaries & rules automatically.${C.reset}`);
    }
    console.log('');
    return r;
  } finally {
    closeDatabase();
  }
}

if (process.argv[1] && process.argv[1].endsWith('savings.js')) {
  runSavings(process.argv.slice(2));
}

/**
 * metrics.js — Real, Auditable Persyst Token Savings & ROI Engine
 *
 * Computes honest token economics from real SQLite data:
 *   1. Live per-call token_metrics rows (selective retrieval + compact wire savings)
 *   2. Historical attested retrieval log (attestations table) for prior calls
 *   3. Corpus compression & stale-memory filtering (active vs. archived/summaries)
 *   4. Injected workspace rule-file overhead (AGENTS.md / .cursorrules)
 *   5. Actionable optimization checks & live optimization runner
 */

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import db, {
  WORKSPACE_ID,
  WORKSPACE_ROOT,
  getContentStats,
  optimizeWorkspaceSummaries
} from './database.js';
import { compressFact } from './summarizer.js';
import { updateWorkspaceRules } from './rules-updater.js';

export function estimateTokens(value) {
  if (value == null) return 0;
  const str = typeof value === 'string' ? value : JSON.stringify(value);
  return Math.ceil(str.length / 4);
}

/**
 * Inspect the compiled Persyst Active Context block inside workspace rules files.
 */
export function inspectRulesContext(workspaceRoot = WORKSPACE_ROOT) {
  const candidates = [
    join(workspaceRoot, '.agents', 'AGENTS.md'),
    join(workspaceRoot, '.cursor', 'rules', 'scopekeep.mdc'),
    join(workspaceRoot, '.github', 'copilot-instructions.md'),
    join(workspaceRoot, '.cursorrules'),
    join(workspaceRoot, '.scopekeeprules.md')
  ];
  const startMarker = '<!-- PERSYST_CONTEXT_START -->';
  const endMarker = '<!-- PERSYST_CONTEXT_END -->';

  for (const filePath of candidates) {
    if (!existsSync(filePath)) continue;
    try {
      const raw = readFileSync(filePath, 'utf8');
      const sIdx = raw.indexOf(startMarker);
      const eIdx = raw.indexOf(endMarker);
      if (sIdx !== -1 && eIdx !== -1 && sIdx < eIdx) {
        const block = raw.slice(sIdx + startMarker.length, eIdx).trim();
        return {
          found: true,
          file: filePath,
          total_file_tokens: estimateTokens(raw),
          injected_tokens: estimateTokens(block),
          injected_chars: block.length
        };
      }
    } catch (_) {}
  }
  return {
    found: false,
    file: null,
    total_file_tokens: 0,
    injected_tokens: 0,
    injected_chars: 0
  };
}

/**
 * Compute full honest workspace ROI and token savings report.
 */
export function computeWorkspaceSavings({ workspaceRoot = WORKSPACE_ROOT } = {}) {
  const activeStats = getContentStats();
  const activeCount = activeStats.memory_count;
  const rawActiveTokens = activeStats.raw_tokens_exact;

  const archivedRow = db.prepare(`
    SELECT COUNT(*) AS count, COALESCE(SUM(LENGTH(content)), 0) AS total_chars
    FROM memories
    WHERE workspace_id = ? AND valid_until IS NOT NULL
  `).get(WORKSPACE_ID);
  const archivedCount = Number(archivedRow?.count || 0);
  const archivedStaleTokens = Math.ceil(Number(archivedRow?.total_chars || 0) / 4);

  const summaryRow = db.prepare(`
    SELECT
      COALESCE(SUM(LENGTH(COALESCE(NULLIF(summary, ''), content))), 0) AS sum_chars,
      SUM(CASE WHEN summary IS NULL OR LENGTH(summary) = 0 OR LENGTH(summary) > 120 THEN 1 ELSE 0 END) AS verbose_summaries
    FROM memories
    WHERE workspace_id = ? AND valid_until IS NULL
  `).get(WORKSPACE_ID);
  const compressedCorpusTokens = Math.ceil(Number(summaryRow?.sum_chars || 0) / 4);
  const verboseSummariesCount = Number(summaryRow?.verbose_summaries || 0);
  const totalCorpusTokens = rawActiveTokens + archivedStaleTokens;
  const summaryCompressionPct = rawActiveTokens > 0
    ? Number((((rawActiveTokens - compressedCorpusTokens) / rawActiveTokens) * 100).toFixed(1))
    : 0;

  const contradictionsCount = Number(db.prepare(`
    SELECT COUNT(DISTINCT c.id) AS count
    FROM contradictions c
    LEFT JOIN memories old_m ON old_m.id = c.old_memory_id
    LEFT JOIN memories new_m ON new_m.id = c.new_memory_id
    WHERE (old_m.workspace_id = ? OR new_m.workspace_id = ?)
      AND COALESCE(c.status, 'superseded') = 'superseded'
  `).get(WORKSPACE_ID, WORKSPACE_ID)?.count || 0);

  // Live measured token_metrics
  const liveAgg = db.prepare(`
    SELECT
      COUNT(*) AS calls,
      COALESCE(SUM(baseline_tokens), 0) AS baseline_tokens,
      COALESCE(SUM(delivered_tokens), 0) AS delivered_tokens,
      COALESCE(SUM(saved_tokens), 0) AS saved_tokens,
      COALESCE(SUM(wire_saved_tokens), 0) AS wire_saved_tokens,
      COALESCE(SUM(memories_delivered), 0) AS memories_delivered,
      COALESCE(SUM(stale_filtered), 0) AS stale_filtered,
      COALESCE(SUM(duplicates_avoided), 0) AS duplicates_avoided
    FROM token_metrics
    WHERE workspace_id = ?
  `).get(WORKSPACE_ID);

  const byTool = db.prepare(`
    SELECT
      tool,
      COUNT(*) AS calls,
      COALESCE(SUM(baseline_tokens), 0) AS baseline_tokens,
      COALESCE(SUM(delivered_tokens), 0) AS delivered_tokens,
      COALESCE(SUM(saved_tokens), 0) AS saved_tokens,
      COALESCE(SUM(wire_saved_tokens), 0) AS wire_saved_tokens,
      COALESCE(SUM(duplicates_avoided), 0) AS duplicates_avoided
    FROM token_metrics
    WHERE workspace_id = ?
    GROUP BY tool
    ORDER BY calls DESC
  `).all(WORKSPACE_ID).map(r => {
    const base = Number(r.baseline_tokens || 0);
    const saved = Number(r.saved_tokens || 0);
    return {
      tool: r.tool,
      calls: Number(r.calls || 0),
      baseline_tokens: base,
      delivered_tokens: Number(r.delivered_tokens || 0),
      saved_tokens: saved,
      wire_saved_tokens: Number(r.wire_saved_tokens || 0),
      duplicates_avoided: Number(r.duplicates_avoided || 0),
      savings_pct: base > 0 ? Number(((saved / base) * 100).toFixed(1)) : 0
    };
  });

  const recentEvents = db.prepare(`
    SELECT tool, agent_id, baseline_tokens, delivered_tokens, saved_tokens, wire_saved_tokens, memories_delivered, stale_filtered, duplicates_avoided, created_at
    FROM token_metrics
    WHERE workspace_id = ?
    ORDER BY id DESC
    LIMIT 10
  `).all(WORKSPACE_ID);

  const liveCalls = Number(liveAgg?.calls || 0);
  const liveRetrievalCalls = db.prepare(`
    SELECT COUNT(*) AS c FROM token_metrics
    WHERE workspace_id = ? AND tool IN ('search_memories', 'get_optimized_context')
  `).get(WORKSPACE_ID)?.c || 0;
  const liveBaselineTokens = Number(liveAgg?.baseline_tokens || 0);
  const liveDeliveredTokens = Number(liveAgg?.delivered_tokens || 0);
  const liveSavedTokens = Number(liveAgg?.saved_tokens || 0);
  const liveWireSavedTokens = Number(liveAgg?.wire_saved_tokens || 0);
  const duplicatesAvoided = Number(liveAgg?.duplicates_avoided || 0);
  const staleFilteredEvents = Number(liveAgg?.stale_filtered || 0);

  // Retroactive estimate for attested queries recorded before token_metrics existed
  const attRows = db.prepare(`
    SELECT memories_retrieved
    FROM attestations
    WHERE workspace_id = ?
  `).all(WORKSPACE_ID);
  const totalAttestations = attRows.length;
  const untrackedAttestations = Math.max(0, totalAttestations - Number(liveRetrievalCalls));
  let historicalBaselineTokens = 0;
  let historicalDeliveredTokens = 0;

  if (untrackedAttestations > 0 && activeCount > 0) {
    const avgMemTokens = Math.max(12, Math.round(rawActiveTokens / activeCount));
    const slice = attRows.slice(0, untrackedAttestations);
    for (const row of slice) {
      let hitCount = 3;
      try {
        const parsed = JSON.parse(row.memories_retrieved || '[]');
        if (Array.isArray(parsed)) hitCount = parsed.length;
      } catch (_) {}
      const estDeliv = Math.min(totalCorpusTokens, hitCount * avgMemTokens + 45);
      historicalBaselineTokens += totalCorpusTokens;
      historicalDeliveredTokens += estDeliv;
    }
  }
  const historicalSavedTokens = Math.max(0, historicalBaselineTokens - historicalDeliveredTokens);

  // Rules file (AGENTS.md / .cursorrules) injection audit
  const rulesCtx = inspectRulesContext(workspaceRoot);
  const rulesPerTurnSaved = rulesCtx.found && totalCorpusTokens > 0
    ? Math.max(0, totalCorpusTokens - rulesCtx.injected_tokens)
    : 0;
  const rulesSavingsPct = rulesCtx.found && totalCorpusTokens > 0
    ? Number((((totalCorpusTokens - rulesCtx.injected_tokens) / totalCorpusTokens) * 100).toFixed(1))
    : 0;

  // Simulated real per-query benchmark (top-5 compact vs full corpus vs legacy verbose)
  const sampleLimit = Math.min(5, activeCount);
  const sampleMems = activeCount > 0
    ? db.prepare(`
        SELECT id, content, summary, importance_score
        FROM memories
        WHERE workspace_id = ? AND valid_until IS NULL
        ORDER BY importance_score DESC, last_accessed DESC
        LIMIT ?
      `).all(WORKSPACE_ID, sampleLimit)
    : [];
  const compactSamplePayload = {
    results: sampleMems.map(m => ({ id: m.id, content: m.content, imp: Number(m.importance_score || 1) })),
    count: sampleMems.length,
    att: 'uuid-ed25519'
  };
  const legacyVerbosePayload = {
    results: sampleMems.map(m => ({
      id: m.id,
      content: m.content,
      summary: m.summary || compressFact(m.content),
      importance_score: m.importance_score,
      created_at: 1796800000,
      last_accessed: 1796800000,
      similarity: 0.72,
      hybrid_score: 0.81,
      keyword_match: true,
      reputation_warning: false,
      provenance: { id: m.id, memory_id: m.id, source_type: 'agent', source_id: 'antigravity', created_at: 1796800000, confidence: 1 }
    })),
    count: sampleMems.length,
    namespace: 'shared',
    attestation: {
      attestation_id: '00000000-0000-4000-8000-000000000000',
      query: 'sha256:' + 'a'.repeat(64),
      timestamp: new Date().toISOString(),
      memories_retrieved: sampleMems.map(m => ({ id: m.id, content_hash: 'b'.repeat(64), score: 0.81 })),
      agent_id: 'antigravity',
      session_id: null,
      workspace_id: WORKSPACE_ID,
      previous_hash: 'c'.repeat(64),
      signature: 'd'.repeat(128),
      hash: 'e'.repeat(64)
    },
    reminder: 'Persyst: if this conversation produces a new decision, rule, config value, or preference, call save_conversation_insights now. Do not wait to be asked.'
  };
  const compactQueryTokens = activeCount > 0 ? estimateTokens(JSON.stringify(compactSamplePayload)) : 0;
  const legacyQueryTokens = activeCount > 0 ? estimateTokens(JSON.stringify(legacyVerbosePayload, null, 2)) : 0;
  const wireReductionPerQuery = Math.max(0, legacyQueryTokens - compactQueryTokens);
  const wireReductionPct = legacyQueryTokens > 0
    ? Number(((wireReductionPerQuery / legacyQueryTokens) * 100).toFixed(1))
    : 0;
  const selectiveQuerySaved = Math.max(0, totalCorpusTokens - compactQueryTokens);
  const selectiveSavingsPct = totalCorpusTokens > 0
    ? Number(((selectiveQuerySaved / totalCorpusTokens) * 100).toFixed(1))
    : 0;

  // Combined honest totals
  const combinedBaselineTokens = liveBaselineTokens + historicalBaselineTokens;
  const combinedDeliveredTokens = liveDeliveredTokens + historicalDeliveredTokens;
  const combinedSavedTokens = liveSavedTokens + historicalSavedTokens;
  const combinedSavingsPct = combinedBaselineTokens > 0
    ? Number(((combinedSavedTokens / combinedBaselineTokens) * 100).toFixed(1))
    : selectiveSavingsPct;

  const totalQueries = liveCalls + untrackedAttestations;

  // Cost estimates based purely on combinedSavedTokens (USD per 1M input tokens)
  const cost = (tokens, ratePerMillion) => Number(((tokens / 1_000_000) * ratePerMillion).toFixed(4));
  const costSavedUsd = {
    claude_sonnet: cost(combinedSavedTokens, 3.0),
    claude_opus: cost(combinedSavedTokens, 15.0),
    gpt4o: cost(combinedSavedTokens, 2.5),
    gemini_pro: cost(combinedSavedTokens, 1.25)
  };
  // Projected per 50-turn coding session (50 turns of rules savings + 10 targeted searches)
  const projectedSessionSaved = (rulesPerTurnSaved * 50) + (selectiveQuerySaved * 10);

  // Honest verdict & actionable recommendations
  const recommendations = [];
  if (activeCount === 0) {
    recommendations.push('No memories stored yet — run `scopekeep ingest` or save key architecture decisions.');
  } else {
    if (verboseSummariesCount > 0) {
      recommendations.push(`${verboseSummariesCount} active memory summary(ies) are verbose/missing — run Optimize to compress.`);
    }
    if (rulesCtx.found && rulesCtx.injected_tokens > 800) {
      recommendations.push(`Active rules context is ${rulesCtx.injected_tokens} tokens/turn — run Optimize to compact under ~650 tokens.`);
    }
    if (activeCount > 0 && compactQueryTokens >= totalCorpusTokens) {
      recommendations.push(`Corpus is very small (${totalCorpusTokens} tokens); selective retrieval pays off most once workspace memory exceeds ~800 tokens.`);
    }
    if (activeCount >= 25 && archivedCount === 0) {
      recommendations.push('Run Consolidate to merge near-duplicate memories and archive outdated facts.');
    }
  }
  if (recommendations.length === 0 && activeCount > 0) {
    recommendations.push('Persyst is well-tuned: compact wire protocol, dense summaries, and budgeted rules active.');
  }

  let verdict = 'NO_DATA';
  let verdictLabel = 'No workspace memories yet';
  if (activeCount > 0) {
    const scorePct = combinedBaselineTokens > 0 ? combinedSavingsPct : selectiveSavingsPct;
    if (scorePct >= 55 && (!rulesCtx.found || rulesCtx.injected_tokens <= 850)) {
      verdict = 'STRONG_SAVING';
      verdictLabel = `Net Positive — ${scorePct}% fewer context tokens per recall`;
    } else if (scorePct >= 20) {
      verdict = 'MODEST_SAVING';
      verdictLabel = `Modest Saving — ${scorePct}% reduction (optimize rules/summaries for more)`;
    } else {
      verdict = 'OVERHEAD';
      verdictLabel = `Low ROI / Overhead — corpus (${totalCorpusTokens} tok) is near per-call overhead`;
    }
  }

  return {
    workspace_id: WORKSPACE_ID,
    workspace_root: workspaceRoot,
    verdict,
    verdict_label: verdictLabel,
    corpus: {
      active_memories: activeCount,
      archived_memories: archivedCount,
      contradictions_resolved: contradictionsCount,
      raw_active_tokens: rawActiveTokens,
      archived_stale_tokens: archivedStaleTokens,
      total_corpus_tokens: totalCorpusTokens,
      compressed_corpus_tokens: compressedCorpusTokens,
      summary_compression_pct: summaryCompressionPct,
      verbose_summaries: verboseSummariesCount
    },
    retrieval: {
      total_tracked_calls: liveCalls,
      historical_attested_calls: untrackedAttestations,
      total_calls: totalQueries,
      live_baseline_tokens: liveBaselineTokens,
      live_delivered_tokens: liveDeliveredTokens,
      live_saved_tokens: liveSavedTokens,
      live_wire_saved_tokens: liveWireSavedTokens,
      historical_saved_tokens: historicalSavedTokens,
      combined_baseline_tokens: combinedBaselineTokens,
      combined_delivered_tokens: combinedDeliveredTokens,
      combined_saved_tokens: combinedSavedTokens,
      combined_savings_pct: combinedSavingsPct,
      duplicates_avoided: duplicatesAvoided,
      stale_filtered_events: staleFilteredEvents,
      by_tool: byTool,
      recent_events: recentEvents
    },
    per_query_benchmark: {
      sample_hits: sampleMems.length,
      full_corpus_tokens: totalCorpusTokens,
      legacy_verbose_wire_tokens: legacyQueryTokens,
      optimized_compact_wire_tokens: compactQueryTokens,
      selective_saved_tokens: selectiveQuerySaved,
      selective_savings_pct: selectiveSavingsPct,
      wire_saved_tokens: wireReductionPerQuery,
      wire_savings_pct: wireReductionPct
    },
    rules_context: {
      ...rulesCtx,
      per_turn_saved_tokens: rulesPerTurnSaved,
      savings_pct: rulesSavingsPct,
      projected_50_turn_session_saved: projectedSessionSaved
    },
    cost_saved_usd: costSavedUsd,
    recommendations
  };
}

/**
 * Actively optimize the workspace for maximum real token savings:
 *   1. Backfill / tighten dense summaries on all active memories
 *   2. Re-compile compact AGENTS.md / .cursorrules Active Context block
 *   3. Return before/after delta report
 */
export async function runTokenOptimization({ workspaceRoot = WORKSPACE_ROOT } = {}) {
  const before = computeWorkspaceSavings({ workspaceRoot });
  const sumRes = optimizeWorkspaceSummaries();
  let rulesRes = { success: false, updated_files: 0 };
  try {
    rulesRes = await updateWorkspaceRules(workspaceRoot);
  } catch (err) {
    rulesRes = { success: false, updated_files: 0, error: err.message };
  }
  const after = computeWorkspaceSavings({ workspaceRoot });
  return {
    ok: true,
    summaries_scanned: sumRes.scanned,
    summaries_updated: sumRes.updated,
    summary_tokens_trimmed: sumRes.tokens_trimmed,
    rules_updated_files: rulesRes.updated_files || 0,
    rules_tokens_before: before.rules_context.injected_tokens,
    rules_tokens_after: after.rules_context.injected_tokens,
    rules_tokens_saved_per_turn: Math.max(0, before.rules_context.injected_tokens - after.rules_context.injected_tokens),
    after
  };
}

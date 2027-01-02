/**
 * search.js — Hybrid Search & Context Optimization Engine
 * 
 * Combines keyword and semantic searches, integrates temporal decay,
 * applies agent reputation scores, generates cryptographic search attestations,
 * builds graph-hopped optimized LLM context prompts, and applies MMR
 * for diverse result retrieval.
 */

import db, {
  stmts,
  searchKeyword,
  searchVector,
  getMemoryById,
  getImportantMemories,
  getRecentMemories,
  boostMemory,
  boostMemoriesBatch,
  getProvenance,
  getSupersessionStatusMap,
  getMemoriesByEntity,
  getAllEntities,
  WORKSPACE_ID,
  WORKSPACE_ROOT
} from './database.js';
import { generateEmbedding } from './embeddings.js';
import { createAttestation } from './attestation.js';
import { searchCache, LRUCache } from './cache.js';
import { jaccardSimilarity, logInfo } from './text-utils.js';
import { compressFact } from './summarizer.js';
import { annotateStalenessList, formatStalePrefix } from './anchors.js';
import {
  applyProjectOverGlobalPrecedence,
  assertGlobalAllowed,
  formatMemoryRef,
  getGlobalStore,
  resolveWorkspaceMode
} from './scopes.js';

let lastDataVersion = 0;
let lastGlobalDataVersion = 0;

/**
 * Demote superseded / pending-review memories below their newer active
 * replacement and attach clear status metadata (#126). If a superseded memory
 * matched a query whose wording favored the older phrasing (e.g. "payments" or
 * "what do we use for billing"), promote/rescue the active replacement so
 * current decisions consistently rank first while keeping older decisions
 * retrievable and labeled.
 */
function applySupersessionRanking(results, {
  scope,
  getSupersessionMapFn,
  fetchActiveMemory,
  buildPromotedResult,
  scoreKey = 'hybrid_score',
  roundDecimals = 4
}) {
  if (!Array.isArray(results) || results.length === 0 || typeof getSupersessionMapFn !== 'function') {
    return results;
  }

  const supersessionMap = getSupersessionMapFn(results.map(r => r.id));
  if (!supersessionMap || supersessionMap.size === 0) {
    return results;
  }

  const roundScore = (val) => {
    const factor = 10 ** roundDecimals;
    return Math.round(val * factor) / factor;
  };

  const list = [...results];
  const byId = new Map(list.map(r => [r.id, r]));

  for (const item of [...list]) {
    const link = supersessionMap.get(item.id);
    if (!link) continue;

    let replacement = byId.get(link.superseded_by) || null;
    const origScore = Number(item[scoreKey] ?? item.hybrid_score ?? 0);

    if (!replacement && typeof fetchActiveMemory === 'function') {
      const activeMem = fetchActiveMemory(link.superseded_by);
      if (!activeMem) continue; // Replacement is outside caller's accessible namespace or inactive
      replacement = buildPromotedResult(activeMem, origScore, item);
      byId.set(replacement.id, replacement);
      list.push(replacement);
    }
    if (!replacement) continue;

    const currentRepScore = Number(replacement[scoreKey] ?? replacement.hybrid_score ?? 0);
    const promotedScore = roundScore(Math.max(currentRepScore, origScore));
    replacement[scoreKey] = promotedScore;
    if (scoreKey !== 'hybrid_score') {
      replacement.hybrid_score = promotedScore;
    }

    item.supersession_status = link.status;
    if (link.status === 'pending_review') {
      item.pending_review = true;
    } else {
      item.superseded = true;
    }
    item.superseded_by = link.superseded_by;
    item.superseded_by_ref = formatMemoryRef(scope, link.superseded_by);

    const demotedScore = roundScore(Math.max(0.0001, Math.min(origScore * 0.5, promotedScore * 0.5)));
    item[scoreKey] = demotedScore;
    if (scoreKey !== 'hybrid_score') {
      item.hybrid_score = demotedScore;
    }
  }

  list.sort((a, b) => {
    const diff = Number(b[scoreKey] ?? 0) - Number(a[scoreKey] ?? 0);
    if (Math.abs(diff) > 1e-6) return diff;
    const aDemoted = a.supersession_status ? 1 : 0;
    const bDemoted = b.supersession_status ? 1 : 0;
    if (aDemoted !== bDemoted) return aDemoted - bDemoted;
    return Number(b.id || 0) - Number(a.id || 0);
  });

  return list;
}

function resolveEffectiveScope(requestedScope = 'auto', action = 'search global memories') {
  const modeInfo = resolveWorkspaceMode();
  const normalized = String(requestedScope || 'auto').trim().toLowerCase();
  if (!['auto', 'project', 'global'].includes(normalized)) {
    throw new Error(`Invalid scope "${requestedScope}". Expected "auto", "project", or "global".`);
  }
  if (normalized === 'global' && modeInfo.sealed) {
    assertGlobalAllowed(action);
  }
  const effectiveScope = modeInfo.sealed ? 'project' : normalized;
  return { modeInfo, effectiveScope };
}

function searchLayerRRF(store, queryText, queryEmbedding, parsedLimit, {
  mode = 'rrf',
  k = 60,
  namespace = 'shared',
  asOf = null,
  applyValidityFilter = true
}) {
  const poolSize = Math.max(parsedLimit * 4, 20);
  const scores = new Map();
  const bm25Ranks = new Map();
  const vectorRanks = new Map();
  const similarities = new Map();

  if (mode === 'rrf' || mode === 'bm25') {
    const keywordHits = queryText && queryText.trim()
      ? store.searchKeyword(queryText, poolSize, namespace)
      : [];
    keywordHits.forEach((hit, idx) => {
      const id = Number(hit.id);
      const rank = idx + 1;
      bm25Ranks.set(id, rank);
      scores.set(id, (scores.get(id) || 0) + 1 / (k + rank));
    });
  }

  if (mode === 'rrf' || mode === 'vector') {
    const vecHits = store.searchVector(queryEmbedding, poolSize, namespace);
    vecHits.forEach((hit, idx) => {
      const id = Number(hit.rowid);
      const rank = idx + 1;
      const sim = Math.max(0, 1 - (hit.distance * hit.distance) / 2);
      vectorRanks.set(id, rank);
      similarities.set(id, sim);
      if (mode === 'vector' || sim >= 0.25 || bm25Ranks.has(id)) {
        scores.set(id, (scores.get(id) || 0) + 1 / (k + rank));
      }
    });
  }

  const candidateIds = Array.from(scores.keys()).sort((a, b) => scores.get(b) - scores.get(a));
  const results = [];

  for (const id of candidateIds) {
    const row = store.getAnyMemoryById(id);
    if (!row) continue;

    if (applyValidityFilter) {
      if (asOf !== null && asOf !== undefined) {
        const validFrom = Number(row.valid_from || 0);
        const validUntil = row.valid_until === null ? Infinity : Number(row.valid_until);
        const assertedAt = Number(row.assertion_time || validFrom);
        if (!(validFrom <= asOf && asOf < validUntil && assertedAt <= asOf)) continue;
      } else if (row.valid_until !== null) {
        continue;
      }
    }

    const prov = store.getProvenance(id);
    results.push({
      id: row.id,
      scope: 'global',
      ref: formatMemoryRef('global', row.id),
      content: row.content,
      summary: row.summary || null,
      importance_score: row.importance_score,
      created_at: row.created_at,
      last_accessed: row.last_accessed,
      valid_from: row.valid_from,
      valid_until: row.valid_until,
      code_anchors: row.code_anchors ?? null,
      similarity: Number((similarities.get(id) ?? 0).toFixed(4)),
      rrf_score: Number(scores.get(id).toFixed(6)),
      hybrid_score: Number(scores.get(id).toFixed(6)),
      bm25_rank: bm25Ranks.get(id) ?? null,
      vector_rank: vectorRanks.get(id) ?? null,
      keyword_match: bm25Ranks.has(id),
      mode,
      provenance: prov || null
    });

    if (results.length >= Math.max(parsedLimit * 2, 10)) break;
  }

  if (asOf === null || asOf === undefined) {
    const ranked = applySupersessionRanking(results, {
      scope: 'global',
      getSupersessionMapFn: (ids) => store.getSupersessionStatusMap(ids),
      fetchActiveMemory: (memId) => store.getMemoryById(memId, namespace),
      buildPromotedResult: (mem, inheritedScore, oldItem) => ({
        id: mem.id,
        scope: 'global',
        ref: formatMemoryRef('global', mem.id),
        content: mem.content,
        summary: mem.summary || null,
        importance_score: mem.importance_score,
        created_at: mem.created_at,
        last_accessed: mem.last_accessed,
        valid_from: mem.valid_from,
        valid_until: mem.valid_until,
        code_anchors: mem.code_anchors ?? null,
        similarity: oldItem.similarity ?? 0,
        rrf_score: inheritedScore,
        hybrid_score: inheritedScore,
        bm25_rank: null,
        vector_rank: null,
        keyword_match: Boolean(oldItem.keyword_match),
        mode,
        provenance: mem.provenance || store.getProvenance(mem.id) || null
      }),
      scoreKey: 'rrf_score',
      roundDecimals: 6
    });
    return ranked.slice(0, parsedLimit);
  }

  return results.slice(0, parsedLimit);
}

function searchGlobalHybrid(store, queryText, queryEmbedding, parsedLimit, ns) {
  const keywordHits = store.searchKeyword(queryText, parsedLimit * 2, ns);
  const keywordIds = new Set(keywordHits.map(r => r.id));

  const vecHits = store.searchVector(queryEmbedding, parsedLimit * 2, ns);
  const semanticResults = vecHits.map(r => ({
    id: Number(r.rowid),
    distance: r.distance,
    similarity: Math.max(0, 1 - (r.distance * r.distance) / 2)
  }));

  const combined = semanticResults
    .map(r => {
      const isKeywordMatch = keywordIds.has(r.id);
      return {
        id: r.id,
        similarity: r.similarity,
        hybrid_score: r.similarity + (isKeywordMatch ? 0.2 : 0),
        keyword_match: isKeywordMatch
      };
    })
    .filter(r => r.keyword_match || r.similarity >= 0.30);

  const semanticIds = new Set(semanticResults.map(r => r.id));
  for (const id of keywordIds) {
    if (!semanticIds.has(id)) {
      combined.push({ id, similarity: 0, hybrid_score: 0.2, keyword_match: true });
    }
  }

  const finalResults = combined
    .map(r => {
      const memory = store.getMemoryById(r.id, ns);
      if (!memory) return null;

      let reputationScore = 1.0;
      let reputationWarning = false;
      const prov = memory.provenance;
      if (prov && prov.source_type === 'agent' && prov.source_id) {
        reputationScore = store.getReputationScore(prov.source_id);
        if (reputationScore < 0.5) reputationWarning = true;
      }

      const finalScore = r.hybrid_score * reputationScore;
      return {
        id: memory.id,
        scope: 'global',
        ref: formatMemoryRef('global', memory.id),
        content: memory.content,
        summary: memory.summary || memory.content,
        importance_score: memory.importance_score,
        created_at: memory.created_at,
        last_accessed: memory.last_accessed,
        code_anchors: memory.code_anchors ?? null,
        similarity: Math.round(r.similarity * 10000) / 10000,
        hybrid_score: Math.round(finalScore * 10000) / 10000,
        keyword_match: r.keyword_match,
        reputation_warning: reputationWarning,
        provenance: prov
      };
    })
    .filter(Boolean);

  const rankedGlobal = applySupersessionRanking(finalResults, {
    scope: 'global',
    getSupersessionMapFn: (ids) => store.getSupersessionStatusMap(ids),
    fetchActiveMemory: (memId) => store.getMemoryById(memId, ns),
    buildPromotedResult: (mem, inheritedScore, oldItem) => ({
      id: mem.id,
      scope: 'global',
      ref: formatMemoryRef('global', mem.id),
      content: mem.content,
      summary: mem.summary || mem.content,
      importance_score: mem.importance_score,
      created_at: mem.created_at,
      last_accessed: mem.last_accessed,
      code_anchors: mem.code_anchors ?? null,
      similarity: oldItem.similarity ?? 0,
      hybrid_score: inheritedScore,
      keyword_match: Boolean(oldItem.keyword_match),
      reputation_warning: false,
      provenance: mem.provenance || store.getProvenance(mem.id) || null
    }),
    scoreKey: 'hybrid_score',
    roundDecimals: 4
  });

  rankedGlobal.sort((a, b) => {
    const diff = parseFloat(b.hybrid_score) - parseFloat(a.hybrid_score);
    if (Math.abs(diff) > 1e-6) return diff;
    const aDemoted = a.supersession_status ? 1 : 0;
    const bDemoted = b.supersession_status ? 1 : 0;
    if (aDemoted !== bDemoted) return aDemoted - bDemoted;
    return Number(b.id || 0) - Number(a.id || 0);
  });
  const pruned = pruneRedundantHits(rankedGlobal, 0.70);
  const selected = applyMMR(pruned, parsedLimit);
  if (typeof store.boostMemoriesBatch === 'function') {
    store.boostMemoriesBatch(selected.map(r => r.id));
  } else {
    for (const r of selected) store.boostMemory(r.id);
  }
  return selected;
}

/**
 * Search memories using both keyword and semantic strategies.
 * Results are cached in the LRU cache for repeated queries.
 * 
 * @param {string} queryText - What to search for
 * @param {number} limit - Max results to return (default: 5)
 * @param {string|null} agentId - Identifying string for the querying agent
 * @param {string|null} sessionId - Session identifier
 * @returns {Promise<Array>} Ranked search results (with .attestation property attached)
 */
/**
 * Reciprocal Rank Fusion (RRF) & Single-Method Baseline Search (M2 / M4).
 * Supports modes: 'rrf' (BM25 + Vector fused with 1/(k + rank)), 'bm25', and 'vector'.
 * Applies temporal validity filter after candidate fusion so current-state and as-of-T queries work uniformly.
 */
export async function searchRRF(queryText, limit = 5, options = {}) {
  queryText = queryText == null ? '' : String(queryText);
  const {
    mode = 'rrf',
    k = 60,
    namespace = 'shared',
    asOf = null,
    applyValidityFilter = true,
    agentId = null,
    sessionId = null,
    skipAttestation = false,
    scope = 'auto'
  } = options;

  const { modeInfo, effectiveScope } = resolveEffectiveScope(scope, 'search global memories');
  const parsedLimit = Math.max(1, Math.floor(limit));
  const poolSize = Math.max(parsedLimit * 4, 20);
  const queryEmbedding = (mode === 'rrf' || mode === 'vector')
    ? await generateEmbedding(queryText || '')
    : null;

  let projectResults = [];
  if (effectiveScope === 'project' || effectiveScope === 'auto') {
    const scores = new Map();
    const bm25Ranks = new Map();
    const vectorRanks = new Map();
    const similarities = new Map();

    if (mode === 'rrf' || mode === 'bm25') {
      const keywordHits = queryText && queryText.trim()
        ? searchKeyword(queryText, poolSize, namespace)
        : [];
      keywordHits.forEach((hit, idx) => {
        const id = Number(hit.id);
        const rank = idx + 1;
        bm25Ranks.set(id, rank);
        scores.set(id, (scores.get(id) || 0) + 1 / (k + rank));
      });
    }

    if (mode === 'rrf' || mode === 'vector') {
      const vecHits = searchVector(queryEmbedding, poolSize, namespace);
      vecHits.forEach((hit, idx) => {
        const id = Number(hit.rowid);
        const rank = idx + 1;
        const sim = Math.max(0, 1 - (hit.distance * hit.distance) / 2);
        vectorRanks.set(id, rank);
        similarities.set(id, sim);
        if (mode === 'vector' || sim >= 0.25 || bm25Ranks.has(id)) {
          scores.set(id, (scores.get(id) || 0) + 1 / (k + rank));
        }
      });
    }

    const candidateIds = Array.from(scores.keys()).sort((a, b) => scores.get(b) - scores.get(a));
    for (const id of candidateIds) {
      const row = db.prepare('SELECT * FROM memories WHERE id = ? AND workspace_id = ?').get(id, WORKSPACE_ID);
      if (!row) continue;

      if (applyValidityFilter) {
        if (asOf !== null && asOf !== undefined) {
          const validFrom = Number(row.valid_from || 0);
          const validUntil = row.valid_until === null ? Infinity : Number(row.valid_until);
          const assertedAt = Number(row.assertion_time || validFrom);
          if (!(validFrom <= asOf && asOf < validUntil && assertedAt <= asOf)) continue;
        } else if (row.valid_until !== null) {
          continue;
        }
      }

      const prov = getProvenance(id);
      projectResults.push({
        id: row.id,
        scope: 'project',
        ref: formatMemoryRef('project', row.id),
        content: row.content,
        summary: row.summary || null,
        importance_score: row.importance_score,
        created_at: row.created_at,
        last_accessed: row.last_accessed,
        valid_from: row.valid_from,
        valid_until: row.valid_until,
        similarity: Number((similarities.get(id) ?? 0).toFixed(4)),
        rrf_score: Number(scores.get(id).toFixed(6)),
        hybrid_score: Number(scores.get(id).toFixed(6)),
        bm25_rank: bm25Ranks.get(id) ?? null,
        vector_rank: vectorRanks.get(id) ?? null,
        keyword_match: bm25Ranks.has(id),
        mode,
        provenance: prov || null
      });

      if (projectResults.length >= Math.max(parsedLimit * 2, 10)) break;
    }

    if (asOf === null || asOf === undefined) {
      projectResults = applySupersessionRanking(projectResults, {
        scope: 'project',
        getSupersessionMapFn: (ids) => getSupersessionStatusMap(ids),
        fetchActiveMemory: (memId) => getMemoryById(memId, namespace),
        buildPromotedResult: (mem, inheritedScore, oldItem) => ({
          id: mem.id,
          scope: 'project',
          ref: formatMemoryRef('project', mem.id),
          content: mem.content,
          summary: mem.summary || null,
          importance_score: mem.importance_score,
          created_at: mem.created_at,
          last_accessed: mem.last_accessed,
          valid_from: mem.valid_from,
          valid_until: mem.valid_until,
          similarity: oldItem.similarity ?? 0,
          rrf_score: inheritedScore,
          hybrid_score: inheritedScore,
          bm25_rank: null,
          vector_rank: null,
          keyword_match: Boolean(oldItem.keyword_match),
          mode,
          provenance: mem.provenance || getProvenance(mem.id) || null
        }),
        scoreKey: 'rrf_score',
        roundDecimals: 6
      }).slice(0, parsedLimit);
    } else {
      projectResults = projectResults.slice(0, parsedLimit);
    }
  }

  let globalResults = [];
  if (effectiveScope === 'global' || effectiveScope === 'auto') {
    const globalStore = getGlobalStore({ createIfMissing: false });
    if (globalStore) {
      globalResults = searchLayerRRF(globalStore, queryText, queryEmbedding, parsedLimit, {
        mode, k, namespace, asOf, applyValidityFilter
      });
    }
  }

  let results;
  let overriddenGlobal = [];
  if (effectiveScope === 'global') {
    results = globalResults.slice(0, parsedLimit);
  } else if (effectiveScope === 'project' || globalResults.length === 0) {
    results = projectResults.slice(0, parsedLimit);
  } else {
    const precedence = applyProjectOverGlobalPrecedence(projectResults, globalResults);
    overriddenGlobal = precedence.overriddenGlobal;
    results = [...projectResults, ...precedence.activeGlobal]
      .sort((a, b) => {
        const diff = (b.rrf_score ?? 0) - (a.rrf_score ?? 0);
        if (Math.abs(diff) > 1e-6) return diff;
        return a.scope === 'project' && b.scope !== 'project' ? -1 : 1;
      })
      .slice(0, parsedLimit);
  }

  const annotatedResults = annotateStalenessList(results, WORKSPACE_ROOT);
  annotatedResults.mode = modeInfo.mode;
  annotatedResults.overridden_global = overriddenGlobal;

  if (!skipAttestation) {
    annotatedResults.attestation = createAttestation(queryText, annotatedResults, agentId, sessionId, { mode: modeInfo.mode });
  } else {
    annotatedResults.attestation = null;
  }

  return annotatedResults;
}

export async function searchHybrid(queryText, limit = 5, agentId = null, sessionId = null, namespace = null, skipAttestation = false, scope = 'auto') {
  queryText = queryText == null ? '' : String(queryText);
  if (typeof limit !== 'number' || isNaN(limit) || limit <= 0) {
    throw new Error('Limit must be a positive integer.');
  }
  const { modeInfo, effectiveScope } = resolveEffectiveScope(scope, 'search global memories');
  const parsedLimit = Math.floor(limit);
  const ns = namespace || 'shared';

  // Sync in-memory cache with external DB changes using sqlite data_version
  try {
    const currentDataVersion = db.pragma('data_version', { simple: true });
    if (currentDataVersion !== lastDataVersion) {
      searchCache.invalidate();
      lastDataVersion = currentDataVersion;
    }
  } catch (_) {}

  const globalStore = (effectiveScope === 'global' || effectiveScope === 'auto')
    ? getGlobalStore({ createIfMissing: false })
    : null;

  if (globalStore) {
    const gv = globalStore.getDataVersion();
    if (gv !== lastGlobalDataVersion) {
      searchCache.invalidate();
      lastGlobalDataVersion = gv;
    }
  }

  // --- Check LRU cache first (Feature 1) ---
  // Include mode, scope, and namespace in cache key to prevent cross-layer/cross-namespace cache hits
  const cacheKey = LRUCache.key(`${modeInfo.mode}:${effectiveScope}:${ns}:${queryText}`, parsedLimit);
  const cached = searchCache.get(cacheKey);
  if (cached) {
    logInfo(`[scopekeep-cache] Cache HIT for query: "${queryText.slice(0, 50)}..."`);
    // Always re-evaluate code-anchor staleness against live files even on warm cache hits
    const refreshed = annotateStalenessList(cached, WORKSPACE_ROOT);
    refreshed.mode = cached.mode;
    refreshed.overridden_global = cached.overridden_global;
    refreshed.attestation = cached.attestation;
    return refreshed;
  }

  const queryEmbedding = await generateEmbedding(queryText);

  let projectResults = [];
  if (effectiveScope === 'project' || effectiveScope === 'auto') {
    // --- Step 1: Keyword search (fast, exact matches) ---
    const keywordHits = searchKeyword(queryText, parsedLimit * 2, ns);
    const keywordIds = new Set(keywordHits.map(r => r.id));

    // --- Step 2: Semantic search (meaning-based) ---
    const vecHits = searchVector(queryEmbedding, parsedLimit * 2, ns);

    const semanticResults = vecHits.map(r => ({
      id: Number(r.rowid),
      distance: r.distance,
      similarity: Math.max(0, 1 - (r.distance * r.distance) / 2)
    }));

    // --- Step 3: Merge results with keyword boost ---
    const combined = semanticResults
      .map(r => {
        const isKeywordMatch = keywordIds.has(r.id);
        return {
          id: r.id,
          similarity: r.similarity,
          hybrid_score: r.similarity + (isKeywordMatch ? 0.2 : 0),
          keyword_match: isKeywordMatch
        };
      })
      .filter(r => r.keyword_match || r.similarity >= 0.30);

    const semanticIds = new Set(semanticResults.map(r => r.id));
    for (const id of keywordIds) {
      if (!semanticIds.has(id)) {
        combined.push({
          id,
          similarity: 0,
          hybrid_score: 0.2,
          keyword_match: true
        });
      }
    }

    // --- Step 4: Fetch full details, apply namespace filter, reputation adjust ---
    const finalResults = combined
      .map(r => {
        const memory = getMemoryById(r.id, ns);
        if (!memory) return null;

        let reputationScore = 1.0;
        let reputationWarning = false;
        const prov = memory.provenance;
        if (prov && prov.source_type === 'agent' && prov.source_id) {
          const agentRow = stmts.getReputationScore.get(prov.source_id, WORKSPACE_ID);
          if (agentRow) {
            reputationScore = agentRow.reputation_score;
            if (reputationScore < 0.5) {
              reputationWarning = true;
            }
          }
        }

        const finalScore = r.hybrid_score * reputationScore;

        return {
          id: memory.id,
          scope: 'project',
          ref: formatMemoryRef('project', memory.id),
          content: memory.content,
          summary: memory.summary || memory.content,
          importance_score: memory.importance_score,
          created_at: memory.created_at,
          last_accessed: memory.last_accessed,
          code_anchors: memory.code_anchors ?? null,
          similarity: Math.round(r.similarity * 10000) / 10000,
          hybrid_score: Math.round(finalScore * 10000) / 10000,
          keyword_match: r.keyword_match,
          reputation_warning: reputationWarning,
          provenance: prov
        };
      })
      .filter(Boolean);

    const rankedProject = applySupersessionRanking(finalResults, {
      scope: 'project',
      getSupersessionMapFn: (ids) => getSupersessionStatusMap(ids),
      fetchActiveMemory: (memId) => getMemoryById(memId, ns),
      buildPromotedResult: (mem, inheritedScore, oldItem) => ({
        id: mem.id,
        scope: 'project',
        ref: formatMemoryRef('project', mem.id),
        content: mem.content,
        summary: mem.summary || mem.content,
        importance_score: mem.importance_score,
        created_at: mem.created_at,
        last_accessed: mem.last_accessed,
        code_anchors: mem.code_anchors ?? null,
        similarity: oldItem.similarity ?? 0,
        hybrid_score: inheritedScore,
        keyword_match: Boolean(oldItem.keyword_match),
        reputation_warning: false,
        provenance: mem.provenance || getProvenance(mem.id) || null
      }),
      scoreKey: 'hybrid_score',
      roundDecimals: 4
    });

    rankedProject.sort((a, b) => {
      const diff = parseFloat(b.hybrid_score) - parseFloat(a.hybrid_score);
      if (Math.abs(diff) > 1e-6) return diff;
      const aDemoted = a.supersession_status ? 1 : 0;
      const bDemoted = b.supersession_status ? 1 : 0;
      if (aDemoted !== bDemoted) return aDemoted - bDemoted;
      return Number(b.id || 0) - Number(a.id || 0);
    });
    const prunedResults = pruneRedundantHits(rankedProject, 0.70);
    projectResults = applyMMR(prunedResults, parsedLimit);
    boostMemoriesBatch(projectResults.map(r => r.id));
  }

  let globalResults = [];
  if (globalStore && (effectiveScope === 'global' || effectiveScope === 'auto')) {
    globalResults = searchGlobalHybrid(globalStore, queryText, queryEmbedding, parsedLimit, ns);
  }

  let mmrResults;
  let overriddenGlobal = [];
  if (effectiveScope === 'global') {
    mmrResults = globalResults;
  } else if (effectiveScope === 'project' || globalResults.length === 0) {
    mmrResults = projectResults;
  } else {
    const precedence = applyProjectOverGlobalPrecedence(projectResults, globalResults);
    overriddenGlobal = precedence.overriddenGlobal;
    const merged = [...projectResults, ...precedence.activeGlobal].sort((a, b) => {
      const diff = parseFloat(b.hybrid_score) - parseFloat(a.hybrid_score);
      if (Math.abs(diff) > 1e-6) return diff;
      return a.scope === 'project' && b.scope !== 'project' ? -1 : 1;
    });
    mmrResults = applyMMR(merged, parsedLimit);
  }

  mmrResults.mode = modeInfo.mode;
  mmrResults.overridden_global = overriddenGlobal;

  // Generate cryptographic attestation for audit trails (skip if called internally)
  let attestation = null;
  if (!skipAttestation) {
    attestation = createAttestation(queryText, mmrResults, agentId, sessionId, { mode: modeInfo.mode });
    mmrResults.attestation = attestation;
  }

  // --- Store raw hits in LRU cache (Feature 1), then attach live code-anchor staleness ---
  searchCache.set(cacheKey, mmrResults);

  const annotatedMmr = annotateStalenessList(mmrResults, WORKSPACE_ROOT);
  annotatedMmr.mode = mmrResults.mode;
  annotatedMmr.overridden_global = mmrResults.overridden_global;
  annotatedMmr.attestation = mmrResults.attestation;
  return annotatedMmr;
}

/**
 * Prune redundant candidate search hits using string / semantic similarity overlap threshold.
 * @param {Array} items
 * @param {number} threshold - Jaccard similarity threshold (default: 0.70)
 * @returns {Array} Pruned items
 */
function pruneRedundantHits(items, threshold = 0.70) {
  const pruned = [];
  for (const item of items) {
    const textA = (item.summary || item.content).toLowerCase();
    let isDuplicate = false;
    for (const kept of pruned) {
      if (
        (item.superseded_by != null && item.superseded_by === kept.id && item.scope === kept.scope) ||
        (kept.superseded_by != null && kept.superseded_by === item.id && item.scope === kept.scope)
      ) {
        continue;
      }
      const textB = (kept.summary || kept.content).toLowerCase();
      const wordsA = new Set(textA.split(/\s+/));
      const wordsB = new Set(textB.split(/\s+/));
      let intersection = 0;
      for (const w of wordsA) if (wordsB.has(w)) intersection++;
      const union = wordsA.size + wordsB.size - intersection;
      const jaccardSim = union > 0 ? (intersection / union) : 0;
      if (jaccardSim >= threshold) {
        isDuplicate = true;
        break;
      }
    }
    if (!isDuplicate) {
      pruned.push(item);
    }
  }
  return pruned;
}

/**
 * Apply Maximal Marginal Relevance (MMR) re-ranking for diverse results.
 * 
 * MMR balances relevance with diversity by penalizing candidates that
 * are too similar to already-selected results.
 * 
 * @param {Array} candidates - Scored search results
 * @param {number} limit - Max results to return
 * @param {number} lambda - Trade-off parameter (0.7 = 70% relevance, 30% diversity)
 * @returns {Array} MMR-reranked results
 */
function applyMMR(candidates, limit, lambda = 0.7) {
  if (candidates.length <= limit) return candidates;

  const selected = [];
  const remaining = [...candidates];

  // Always pick the top-scored result first
  selected.push(remaining.shift());

  while (selected.length < limit && remaining.length > 0) {
    let bestIdx = -1;
    let bestMMRScore = -Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i];
      const relevance = parseFloat(candidate.hybrid_score);

      // Calculate max similarity to any already-selected result
      // Using content-based Jaccard similarity as a proxy
      let maxSimToSelected = 0;
      for (const sel of selected) {
        const sim = jaccardSimilarity(candidate.content, sel.content);
        if (sim > maxSimToSelected) maxSimToSelected = sim;
      }

      // MMR score = λ * relevance - (1 - λ) * max_similarity_to_selected
      const mmrScore = lambda * relevance - (1 - lambda) * maxSimToSelected;

      if (mmrScore > bestMMRScore) {
        bestMMRScore = mmrScore;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      selected.push(remaining.splice(bestIdx, 1)[0]);
    } else {
      break;
    }
  }

  return selected;
}

/**
 * Optimizes the retrieved context by walking the knowledge graph and compressing content to fit max_tokens.
 * 
 * @param {string} queryText - User's query
 * @param {number} maxTokens - Hard limit of tokens for context prompt
 * @param {string|null} agentId - Querying agent identifier
 * @param {string|null} sessionId - Current session ID
 */
export async function getOptimizedContext(queryText, maxTokens, agentId = null, sessionId = null, namespace = null, intentParam = null, scope = 'auto') {
  queryText = queryText == null ? '' : String(queryText);
  const { modeInfo, effectiveScope } = resolveEffectiveScope(scope, 'read global context');

  // Classify intent and urgency early to adjust token budget dynamically
  const { intent, urgency } = classifyIntentAndUrgency(queryText, intentParam);
  let targetMaxTokens = maxTokens;
  if (intent === 'general' || intent === 'testing') {
    targetMaxTokens = Math.min(maxTokens, 1500);
  }

  const projectCandidates = new Map();
  const globalCandidates = new Map();

  if (effectiveScope === 'project' || effectiveScope === 'auto') {
    // Extract entities mentioned in the query text to seed the graph search directly
    const entities = getAllEntities(100);
    const matchedEntityIds = new Set();
    for (const ent of entities) {
      const entNameLower = ent.name.toLowerCase();
      if (queryText.toLowerCase().includes(entNameLower)) {
        matchedEntityIds.add(ent.id);
      }
    }

    // 1. Run project hybrid search to fetch top 20 memories as seeds
    const searchHits = await searchHybrid(queryText, 20, agentId, sessionId, namespace, true, 'project');

    for (const hit of searchHits) {
      projectCandidates.set(hit.id, {
        id: hit.id,
        scope: 'project',
        ref: formatMemoryRef('project', hit.id),
        content: hit.content,
        summary: hit.summary || compressFact(hit.content),
        importance_score: hit.importance_score,
        created_at: hit.created_at,
        last_accessed: hit.last_accessed,
        code_anchors: hit.code_anchors ?? null,
        score: parseFloat(hit.hybrid_score),
        provenance: hit.provenance,
        ...(hit.supersession_status ? { supersession_status: hit.supersession_status } : {}),
        ...(hit.pending_review ? { pending_review: true } : {}),
        ...(hit.superseded ? { superseded: true } : {}),
        ...(hit.superseded_by != null ? { superseded_by: hit.superseded_by } : {}),
        ...(hit.superseded_by_ref ? { superseded_by_ref: hit.superseded_by_ref } : {}),
        source: 'search'
      });
    }

    // 2. Perform Graph Hop (multi-hop traversal) inside project DB
    const hopQueue = [];
    const visitedNodes = new Set();

    for (const entId of matchedEntityIds) {
      const key = `entity:${entId}`;
      if (!visitedNodes.has(key)) {
        visitedNodes.add(key);
        hopQueue.push({ id: entId, type: 'entity', depth: 0 });
      }
    }

    for (const hit of searchHits) {
      const key = `memory:${hit.id}`;
      if (!visitedNodes.has(key)) {
        visitedNodes.add(key);
        hopQueue.push({ id: hit.id, type: 'memory', depth: 0 });
      }
    }

    while (hopQueue.length > 0) {
      const { id, type, depth } = hopQueue.shift();
      if (depth >= 6) continue;

      const connectedEdges = stmts.getEdgesBySourceAndType.all(WORKSPACE_ID, id, type, id, type);
      for (const edge of connectedEdges) {
        let nextId, nextType;
        if (edge.source_id === id && edge.source_type === type) {
          nextId = edge.target_id;
          nextType = edge.target_type;
        } else {
          nextId = edge.source_id;
          nextType = edge.source_type;
        }
        const key = `${nextType}:${nextId}`;
        if (!visitedNodes.has(key)) {
          visitedNodes.add(key);
          hopQueue.push({ id: nextId, type: nextType, depth: depth + 1 });
        }
      }

      if (type === 'memory') {
        const memoryRow = stmts.getMemoryContentById.get(id, WORKSPACE_ID);
        if (memoryRow && memoryRow.content) {
          const contentLower = memoryRow.content.toLowerCase();
          for (const ent of entities) {
            if (contentLower.includes(ent.name.toLowerCase())) {
              const nextKey = `entity:${ent.id}`;
              if (!visitedNodes.has(nextKey)) {
                visitedNodes.add(nextKey);
                hopQueue.push({ id: ent.id, type: 'entity', depth: depth + 1 });
              }
            }
          }
        }
      } else if (type === 'entity') {
        const ent = entities.find(e => e.id === id);
        if (ent && ent.name) {
          const matchingMemories = stmts.getMemoryLikeContent.all(`%${ent.name}%`, WORKSPACE_ID);
          for (const row of matchingMemories) {
            const nextKey = `memory:${row.id}`;
            if (!visitedNodes.has(nextKey)) {
              visitedNodes.add(nextKey);
              hopQueue.push({ id: row.id, type: 'memory', depth: depth + 1 });
            }
          }
        }
      }
    }

    for (const key of visitedNodes) {
      const [type, idStr] = key.split(':');
      if (type === 'memory') {
        const memId = Number(idStr);
        if (projectCandidates.has(memId)) continue;
        const other = getMemoryById(memId, namespace);
        if (!other) continue;
        let baseScore = 0.4;
        if (searchHits.length > 0) {
          const maxSearchScore = Math.max(...searchHits.map(h => parseFloat(h.hybrid_score)));
          baseScore = maxSearchScore * 0.5;
        }
        const otherProv = getProvenance(memId);
        projectCandidates.set(memId, {
          id: other.id,
          scope: 'project',
          ref: formatMemoryRef('project', other.id),
          content: other.content,
          summary: other.summary || compressFact(other.content),
          importance_score: other.importance_score,
          created_at: other.created_at,
          last_accessed: other.last_accessed,
          code_anchors: other.code_anchors ?? null,
          score: baseScore,
          provenance: otherProv,
          source: 'hop'
        });
      }
    }
  }

  // Global layer candidates (only in shared mode when global store exists)
  if (effectiveScope === 'global' || effectiveScope === 'auto') {
    const globalStore = getGlobalStore({ createIfMissing: false });
    if (globalStore) {
      const globalHits = await searchHybrid(queryText, 20, agentId, sessionId, namespace, true, 'global');
      for (const hit of globalHits) {
        globalCandidates.set(hit.id, {
          id: hit.id,
          scope: 'global',
          ref: formatMemoryRef('global', hit.id),
          content: hit.content,
          summary: hit.summary || compressFact(hit.content),
          importance_score: hit.importance_score,
          created_at: hit.created_at,
          last_accessed: hit.last_accessed,
          code_anchors: hit.code_anchors ?? null,
          score: parseFloat(hit.hybrid_score),
          provenance: hit.provenance,
          source: 'search'
        });
      }
    }
  }

  // Session-brief fallback: when a generic SessionStart / compaction query
  // has no lexical/vector match (e.g. a single project Decision with domain-specific
  // terms), fall back to top important + recent memories so stored rules aren't dropped.
  if (intent === 'session_context') {
    if ((effectiveScope === 'project' || effectiveScope === 'auto') && projectCandidates.size === 0) {
      const fallbackProject = [
        ...getImportantMemories(10, namespace),
        ...getRecentMemories(5, namespace)
      ];
      for (const mem of fallbackProject) {
        if (projectCandidates.has(mem.id)) continue;
        projectCandidates.set(mem.id, {
          id: mem.id,
          scope: 'project',
          ref: formatMemoryRef('project', mem.id),
          content: mem.content,
          summary: mem.summary || compressFact(mem.content),
          importance_score: mem.importance_score,
          created_at: mem.created_at,
          last_accessed: mem.last_accessed,
          code_anchors: mem.code_anchors ?? null,
          score: Number(mem.importance_score || 0.5),
          provenance: getProvenance(mem.id),
          source: 'fallback_important'
        });
      }
    }

    if ((effectiveScope === 'global' || effectiveScope === 'auto') && globalCandidates.size === 0) {
      const globalStore = getGlobalStore({ createIfMissing: false });
      if (globalStore) {
        const fallbackGlobal = globalStore.getImportantMemories(5, namespace);
        for (const mem of fallbackGlobal) {
          if (globalCandidates.has(mem.id)) continue;
          globalCandidates.set(mem.id, {
            id: mem.id,
            scope: 'global',
            ref: formatMemoryRef('global', mem.id),
            content: mem.content,
            summary: mem.summary || compressFact(mem.content),
            importance_score: mem.importance_score,
            created_at: mem.created_at,
            last_accessed: mem.last_accessed,
            code_anchors: mem.code_anchors ?? null,
            score: Number(mem.importance_score || 0.5) * 0.9,
            provenance: mem.provenance,
            source: 'fallback_important'
          });
        }
      }
    }
  }

  // Project wins over conflicting global items
  const projectList = Array.from(projectCandidates.values());
  const globalList = Array.from(globalCandidates.values());
  const { activeGlobal, overriddenGlobal } = applyProjectOverGlobalPrecedence(projectList, globalList);

  // 3. Apply Scoring Adjustments
  const now = Math.floor(Date.now() / 1000);
  const list = [...projectList, ...activeGlobal];

  for (const c of list) {
    const hours = Math.max(0, (now - c.last_accessed) / 3600);
    c.score *= Math.exp(-0.01 * hours);

    let reputationScore = 1.0;
    if (c.provenance && c.provenance.source_type === 'agent' && c.provenance.source_id) {
      if (c.scope === 'global') {
        const gs = getGlobalStore({ createIfMissing: false });
        if (gs) reputationScore = gs.getReputationScore(c.provenance.source_id);
      } else {
        const agentRow = db.prepare('SELECT reputation_score FROM agent_stats WHERE agent_id = ?').get(c.provenance.source_id);
        if (agentRow) reputationScore = agentRow.reputation_score;
      }
    }
    c.score *= reputationScore;
  }

  // 4. Sort candidates (project preferred on ties)
  list.sort((a, b) => {
    const diff = b.score - a.score;
    if (Math.abs(diff) > 1e-6) return diff;
    return a.scope === 'project' && b.scope !== 'project' ? -1 : 1;
  });

  // 5. Compress context to fit maxTokens with on-the-fly diversity check & summary fallback
  let currentTokens = 0;
  let compressedUsed = 0;
  const accepted = [];

  for (const c of list) {
    let isRedundant = false;
    for (const acc of accepted) {
      const sim = jaccardSimilarity(c.content, acc.content);
      if (sim > 0.60) {
        isRedundant = true;
        break;
      }
    }
    if (isRedundant) continue;

    const fullTokens = Math.max(1, Math.ceil(c.content.length / 4) + 4);
    if (currentTokens + fullTokens <= targetMaxTokens) {
      currentTokens += fullTokens;
      accepted.push({ ...c, rendered_text: c.content, compressed: false });
      continue;
    }

    const dense = c.summary || compressFact(c.content);
    const denseTokens = Math.max(1, Math.ceil(dense.length / 4) + 4);
    if (dense && dense.length < c.content.length && currentTokens + denseTokens <= targetMaxTokens) {
      currentTokens += denseTokens;
      compressedUsed += 1;
      accepted.push({ ...c, rendered_text: dense, compressed: true });
    }
  }

  const annotatedAccepted = annotateStalenessList(accepted, WORKSPACE_ROOT);
  const suggested_actions = generateSuggestedActions(annotatedAccepted, intent, urgency);

  // 6. Format compact LLM injection context string with scope labels & stale warnings
  let context = `=== MEMORY CONTEXT [Intent: ${intent} | Urgency: ${urgency}] ===\n`;

  if (suggested_actions.length > 0) {
    context += '[Suggested Actions]\n';
    for (const action of suggested_actions.slice(0, 3)) {
      context += `- ${action}\n`;
    }
  }

  context += '[Memories]\n';
  if (annotatedAccepted.length === 0) {
    context += 'No relevant memories retrieved.\n';
  } else {
    const maxContextChars = Math.max(256, targetMaxTokens * 4);
    for (const a of annotatedAccepted) {
      const scopeTag = a.scope ? `[${a.scope}] ` : '';
      const stalePrefix = formatStalePrefix(a);
      const supersessionPrefix = a.supersession_status
        ? (a.supersession_status === 'pending_review'
            ? `[pending review — superseded by #${a.superseded_by}] `
            : `[superseded by #${a.superseded_by}] `)
        : '';
      const line = `${stalePrefix}${supersessionPrefix}${scopeTag}#${a.id}: ${a.rendered_text || a.content}\n`;
      if (context.length + line.length + 12 > maxContextChars && context.includes('#')) {
        break;
      }
      context += line;
    }
  }
  context += '=== END ===';

  // Bug 8 fix: Skip attestation when no results to avoid audit noise
  let attestation = null;
  if (annotatedAccepted.length > 0) {
    attestation = createAttestation(queryText, annotatedAccepted, agentId, sessionId, { mode: modeInfo.mode });
  }

  return {
    context,
    memories: annotatedAccepted,
    overridden_global: overriddenGlobal,
    mode: modeInfo.mode,
    attestation,
    intent,
    urgency,
    suggested_actions,
    compressed_count: compressedUsed
  };
}

/**
 * Analyze relationship between two similar memories based on token sets.
 * @param {string} a - Content of memory A
 * @param {string} b - Content of memory B
 * @returns {{ type: 'duplicate'|'subset'|'contradiction'|'different', keep?: 'a'|'b'|'canonical' }}
 */
function checkRelationship(a, b) {
  const getWords = (text) => new Set(text.toLowerCase().split(/\s+/).map(w => w.replace(/[.,\/#!$%\^&\*;:{}=\-_`~()]/g, "")).filter(Boolean));
  const wordsA = getWords(a);
  const wordsB = getWords(b);

  if (wordsA.size === 0 || wordsB.size === 0) return { type: 'duplicate', keep: 'a' };

  let intersection = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) intersection++;
  }

  const overlapA = intersection / wordsA.size;
  const overlapB = intersection / wordsB.size;

  const union = wordsA.size + wordsB.size - intersection;
  const jaccard = 1 - (intersection / union);

  if (jaccard === 0) {
    return { type: 'duplicate', keep: 'a' };
  }

  // Contradiction: similar topic, differing key terms
  if (jaccard > 0.15 && jaccard < 0.65) {
    return { type: 'contradiction' };
  }

  // Subset check
  if (overlapA > 0.85 && wordsB.size > wordsA.size) {
    return { type: 'subset', keep: 'b' };
  }
  if (overlapB > 0.85 && wordsA.size > wordsB.size) {
    return { type: 'subset', keep: 'a' };
  }

  // Duplicate
  if (jaccard < 0.25) {
    return { type: 'duplicate', keep: 'canonical' };
  }

  return { type: 'different' };
}

/**
 * Performs memory consolidation by merging highly similar memories.
 * Bug 6 fix: DB mutations are wrapped in a transaction for atomicity.
 */
export async function consolidateMemories(namespace = null, scope = 'auto') {
  if (namespace === 'all') throw new Error('Cross-workspace consolidation is disabled.');
  const { modeInfo, effectiveScope } = resolveEffectiveScope(scope, 'consolidate global memories');

  const proposals = [];
  if (effectiveScope === 'project' || effectiveScope === 'auto') {
    const access = new Set(['shared']);
    const configuredProject = process.env.SCOPEKEEP_PROJECT || process.env.PERSYST_PROJECT;
    if (configuredProject) access.add(configuredProject.toLowerCase());
    if (namespace) String(namespace).split(',').forEach(value => access.add(value.trim().toLowerCase()));
    const allowed = Array.from(access).filter(Boolean);
    const placeholders = allowed.map(() => '?').join(',');
    const activeMemories = db.prepare(`
      SELECT * FROM memories
      WHERE workspace_id = ? AND valid_until IS NULL AND namespace IN (${placeholders})
    `).all(WORKSPACE_ID, ...allowed);

    const proposalVisited = new Set();
    for (const memory of activeMemories) {
      if (proposalVisited.has(memory.id)) continue;
      const embedding = stmts.getVecByRowId.get(memory.id);
      if (!embedding) continue;

      const candidates = [];
      for (const hit of stmts.consolidateVecSearch.all(embedding.embedding)) {
        const candidateId = Number(hit.id);
        if (candidateId === memory.id || proposalVisited.has(candidateId)) continue;
        const similarity = Math.max(0, 1 - (hit.distance * hit.distance) / 2);
        if (similarity <= 0.80) continue;
        const candidate = stmts.getMemoryByIdRaw.get(candidateId, WORKSPACE_ID);
        if (!candidate || !allowed.includes(candidate.namespace)) continue;
        const relationship = checkRelationship(memory.content, candidate.content);
        if (relationship.type === 'different') continue;
        candidates.push({
          id: candidate.id,
          scope: 'project',
          ref: formatMemoryRef('project', candidate.id),
          content: candidate.content,
          similarity: Math.round(similarity * 10000) / 10000,
          relationship
        });
      }

      if (candidates.length > 0) {
        proposalVisited.add(memory.id);
        candidates.forEach(candidate => proposalVisited.add(candidate.id));
        proposals.push({
          scope: 'project',
          canonical_candidate: {
            id: memory.id,
            scope: 'project',
            ref: formatMemoryRef('project', memory.id),
            content: memory.content
          },
          related_candidates: candidates,
          status: 'review_required'
        });
      }
    }
  }

  let globalProposals = [];
  if (effectiveScope === 'global' || effectiveScope === 'auto') {
    const globalStore = getGlobalStore({ createIfMissing: false });
    if (globalStore) {
      globalProposals = globalStore.consolidate(namespace);
    }
  }

  if (effectiveScope === 'global') {
    return {
      success: true,
      mode: 'review_only',
      workspace_mode: modeInfo.mode,
      scope: 'global',
      consolidated_groups: 0,
      proposed_groups: globalProposals.length,
      proposals: globalProposals,
      details: []
    };
  }

  return {
    success: true,
    mode: 'review_only',
    workspace_mode: modeInfo.mode,
    scope: effectiveScope,
    consolidated_groups: 0,
    proposed_groups: proposals.length,
    proposals,
    ...(modeInfo.sealed ? {} : {
      global_proposed_groups: globalProposals.length,
      global_proposals: globalProposals
    }),
    details: []
  };
}

/**
 * Classify context retrieval intent and urgency level using heuristic analysis.
 */
function classifyIntentAndUrgency(queryText, intentParam = null) {
  if (intentParam === 'session_context') {
    return { intent: 'session_context', urgency: 'low' };
  }

  const queryLower = (queryText || '').toLowerCase();
  
  // 1. Determine Intent
  let intent = intentParam || 'general';
  if (intent === 'general' || !intent) {
    if (/(?:db|database|sqlite|sql|table|migration|schema)/i.test(queryLower)) {
      intent = 'database_management';
    } else if (/(?:deploy|ci|cd|vercel|publish|release|prod|staging)/i.test(queryLower)) {
      intent = 'deployment';
    } else if (/(?:style|css|html|theme|design|layout|align|color|font)/i.test(queryLower)) {
      intent = 'ui_styling';
    } else if (/(?:test|spec|unit|mock|heavy|smoke)/i.test(queryLower)) {
      intent = 'testing';
    } else if (/(?:error|bug|fail|crash|break|exception|stack|trace|refused|debug)/i.test(queryLower)) {
      intent = 'debugging';
    }
  }

  // 2. Determine Urgency
  let urgency = 'low';
  if (/(?:panic|emergency|broken|critical|urgent|fatal|security|leak|bypass|vulnerability)/i.test(queryLower)) {
    urgency = 'critical';
  } else if (/(?:fail|error|crash|prevent|stop|warn|warning|issue|broken)/i.test(queryLower)) {
    urgency = 'high';
  } else if (/(?:update|change|add|tweak|check|verify)/i.test(queryLower)) {
    urgency = 'medium';
  }

  return { intent, urgency };
}

/**
 * Generate actionable suggested actions based on active memories and query classification.
 */
function generateSuggestedActions(memories, intent, urgency) {
  const actions = [];

  // General recommendation based on intent
  if (intent === 'debugging') {
    actions.push('Inspect the recent error logs and verify SQLite/system constraints.');
  } else if (intent === 'ui_styling') {
    actions.push('Verify UI layouts conform to user design preferences.');
  } else if (intent === 'database_management') {
    actions.push('Ensure database migrations are applied and referential integrity is checked.');
  }

  for (const m of memories) {
    const content = m.content.toLowerCase();
    
    // Check for rules/decisions in memory content
    if (content.includes('decision:') || content.includes('rule:')) {
      actions.push(`Adhere to guideline: ${m.content.slice(0, 100)}...`);
    } else if (content.includes('prefer')) {
      actions.push(`Apply user preference: ${m.content.slice(0, 100)}...`);
    } else if (content.includes('error') || content.includes('bug') || content.includes('fix')) {
      actions.push(`Reference past fix: ${m.content.slice(0, 100)}...`);
    }
  }

  // Safety guideline if critical
  if (urgency === 'critical') {
    actions.unshift('CAUTION: Address security, vulnerability, or critical stability factors immediately.');
  }

  // Deduplicate
  return Array.from(new Set(actions));
}

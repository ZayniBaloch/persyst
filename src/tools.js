/**
 * tools.js — MCP Tool Definitions & Handlers
 * 
 * Defines the MCP tools that AI agents can call.
 * 
 * v2.0 changes:
 * - Bug 1: Uses memoryExistsByHashPrefix for git dedup
 * - Bug 3: Exports cleanupWatchers for graceful shutdown
 * - Bug 7 + Feature 4: Memory content size validation
 * - Feature 1: Cache invalidation on write operations
 * - Feature 2: Contradiction detection on add_memory
 */

import { z } from 'zod';
import { relative, resolve } from 'path';
import { generateEmbedding, generateEmbeddingsBatch } from './embeddings.js';
import db, {
  stmts,
  insertMemory,
  insertMemoryWithVector,
  runInTransaction,
  insertVector,
  redactSecrets,
  getMemory,
  updateMemoryContent,
  deleteMemory,
  deleteVec,
  getRecentMemories,
  getMemoriesAsOf,
  getImportantMemories,
  insertEntity,
  getEntityByName,
  insertEdge,
  getMemoriesByEntity,
  getAllEntities,
  memoryExists,
  memoryExistsByHashPrefix,
  getMemoryByContent,
  boostMemory,
  logContradiction,
  logPendingContradiction,
  getProvenance,
  incrementAgentStat,
  getAllAgentStats,
  getAttestationsByDateRange,
  getMemoryHistoryChain,
  searchAllMemoriesFts,
  searchKeyword,
  getAnyMemoryById,
  searchVector,
  getMemoryById,
  getActiveMemoryCount,
  getNamespaceStats,
  getContentStats,
  recordTokenMetric,
  escapeLikePattern,
  WORKSPACE_ID,
  WORKSPACE_ROOT
} from './database.js';
import { computeWorkspaceSavings, estimateTokens, runTokenOptimization } from './metrics.js';
import { searchHybrid, searchRRF, getOptimizedContext, consolidateMemories } from './search.js';
import { jaccardDistance } from './text-utils.js';
import { evaluateContradictionPair } from './contradiction-detector.js';
import { extractHeuristic } from './extractor-heuristic.js';
import { updateWorkspaceRules } from './rules-updater.js';
import { getRecentCommits } from './git.js';
import { verifyChainIntegrity } from './attestation.js';
import { searchCache } from './cache.js';
import { scanAndSanitize } from './secret-scanner.js';
import { memoryEventBus } from './events.js';
import { SAVE_REMINDER } from './server-instructions.js';
import { isEnvEnabled } from './env.js';
import { resolveCodeAnchors, annotateStaleness, annotateStalenessList } from './anchors.js';
import {
  VALID_TOOL_PROFILES,
  CORE_PROFILE_TOOLS,
  COMPACT_CORE_TOOLS,
  parseProfileArg,
  resolveToolsetMode,
  applyCoreLeanMetadata
} from './tool-profile.js';
export {
  VALID_TOOL_PROFILES,
  CORE_PROFILE_TOOLS,
  COMPACT_CORE_TOOLS,
  parseProfileArg,
  resolveToolsetMode
};
import {
  applyProjectOverGlobalPrecedence,
  assertGlobalAllowed,
  decorateMemory,
  detectInsightScope,
  evaluateLayerConflict,
  formatMemoryRef,
  getGlobalStatusSummary,
  getGlobalStore,
  parseMemoryRef,
  resolveWorkspaceMode
} from './scopes.js';

// ============================================================
// CONSTANTS
// ============================================================

/** Maximum allowed memory content length (10,000 characters) */
const MAX_MEMORY_CONTENT_LENGTH = 10000;

/** Minimum content length (must have actual content) */
const MIN_MEMORY_CONTENT_LENGTH = 1;

function getAccessNamespace(agentId = null) {
  const normalizedAgent = agentId ? String(agentId).trim().toLowerCase() : null;
  const projectRaw = process.env.SCOPEKEEP_PROJECT || process.env.PERSYST_PROJECT;
  const project = projectRaw ? projectRaw.trim().toLowerCase() : null;
  return [normalizedAgent, project].filter(Boolean).join(',') || null;
}

function resolveReadScope(requestedScope = 'auto', action = 'read global memories') {
  const modeInfo = resolveWorkspaceMode();
  const normalized = String(requestedScope || 'auto').trim().toLowerCase();
  if (!['auto', 'project', 'global'].includes(normalized)) {
    throw new Error(`Invalid scope "${requestedScope}". Expected "auto", "project", or "global".`);
  }
  if (normalized === 'global' && modeInfo.sealed) {
    assertGlobalAllowed(action);
  }
  return {
    modeInfo,
    effectiveScope: modeInfo.sealed ? 'project' : normalized
  };
}

function assertWorkspacePath(candidatePath) {
  const resolvedPath = resolve(candidatePath);
  const rel = relative(WORKSPACE_ROOT, resolvedPath);
  if (rel.startsWith('..') || resolve(WORKSPACE_ROOT, rel) !== resolvedPath) {
    throw new Error('Repository path must be inside the active workspace.');
  }
  return resolvedPath;
}

function parseAsOfTimestamp(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) throw new Error('as_of must be a valid timestamp.');
    // Accept Unix seconds for CLI convenience, while storing/querying in ms.
    return Math.trunc(value < 100000000000 ? value * 1000 : value);
  }
  const parsed = Date.parse(String(value));
  if (!Number.isFinite(parsed)) {
    throw new Error('as_of must be an ISO-8601 date or Unix timestamp.');
  }
  return parsed;
}

// ============================================================
// WATCHER REGISTRY
// ============================================================

// In-memory registry of active git watchers
const watchers = new Map();

/**
 * Clean up all active git watchers. Called during graceful shutdown.
 * (Bug 3 fix: prevents memory leak from orphaned setInterval handles)
 */
export function cleanupWatchers() {
  for (const [repoPath, intervalId] of watchers.entries()) {
    clearInterval(intervalId);
    console.error(`[scopekeep-watcher] Stopped watching: ${repoPath}`);
  }
  watchers.clear();
}

// ============================================================
// VALIDATION HELPERS
// ============================================================

/**
 * Validate memory content for size and emptiness.
 * @param {string} content - The content to validate
 * @returns {{ valid: boolean, error?: string }} Validation result
 */
function validateMemoryContent(content) {
  if (!content || content.trim().length < MIN_MEMORY_CONTENT_LENGTH) {
    return { valid: false, error: 'Memory content cannot be empty or whitespace-only.' };
  }
  if (content.length > MAX_MEMORY_CONTENT_LENGTH) {
    return {
      valid: false,
      error: `Memory content exceeds maximum length of ${MAX_MEMORY_CONTENT_LENGTH} characters (got ${content.length}). Please split into smaller memories.`
    };
  }
  return { valid: true };
}

// Debounce workspace rules file writes during rapid write bursts (#125)
let pendingRulesUpdateTimer = null;
function scheduleWorkspaceRulesUpdate(root) {
  if (process.env.NODE_ENV === 'test') return;
  if (pendingRulesUpdateTimer) clearTimeout(pendingRulesUpdateTimer);
  pendingRulesUpdateTimer = setTimeout(() => {
    pendingRulesUpdateTimer = null;
    updateWorkspaceRules(root).catch(() => {});
  }, 200);
  if (typeof pendingRulesUpdateTimer.unref === 'function') {
    pendingRulesUpdateTimer.unref();
  }
}

// Lightweight corpus stats cache for search_memories token ROI accounting (#125)
let cachedCorpusSnapshot = null;
function getCachedCorpusStats() {
  let dv = 0;
  try { dv = db.pragma('data_version', { simple: true }); } catch (_) {}
  const activeCountRow = db.prepare('SELECT COUNT(*) AS c, COALESCE(MAX(id), 0) AS m FROM memories WHERE workspace_id = ? AND valid_until IS NULL').get(WORKSPACE_ID);
  const key = `${dv}:${activeCountRow?.c || 0}:${activeCountRow?.m || 0}`;
  if (cachedCorpusSnapshot && cachedCorpusSnapshot.key === key) {
    return cachedCorpusSnapshot.data;
  }
  const corpusStats = getContentStats();
  const archivedRow = db.prepare('SELECT COUNT(*) AS c, COALESCE(SUM(LENGTH(content)), 0) AS ch FROM memories WHERE workspace_id = ? AND valid_until IS NOT NULL').get(WORKSPACE_ID);
  const data = { corpusStats, archivedRow };
  cachedCorpusSnapshot = { key, data };
  return data;
}

/**
 * Internal logic for storing a new memory (dedup, vector creation, contradiction detection).
 * Shared by both the stdio MCP tool and the HTTP Gateway server.
 */
export async function addMemoryInternal({ content, importance = 1.0, agent_id, session_id, shared = true, auto_supersede = false, scope = 'project', anchors, file_paths, precomputedEmbedding = null, deferSideEffects = false }) {
  try {
    const modeInfo = resolveWorkspaceMode();
    const targetScope = String(scope || 'project').trim().toLowerCase();
    if (targetScope !== 'project' && targetScope !== 'global') {
      return { error: `Invalid scope "${scope}". Expected "project" or "global".` };
    }
    if (targetScope === 'global') {
      assertGlobalAllowed('write global memories');
    }

    const normalizedAgentId = agent_id ? agent_id.toLowerCase() : null;

    // Redact secrets/credentials and PII on write for BOTH project and global layers
    const sanitized = scanAndSanitize(content);
    const redactedContent = redactSecrets(sanitized.sanitizedText);

    // Bug 7 + Feature 4: Validate content size
    const validation = validateMemoryContent(redactedContent);
    if (!validation.valid) {
      return { error: validation.error };
    }

    // Derive namespace from agent_id, project env, and shared flag (unchanged inside each layer)
    const namespace = shared ? 'shared' : (normalizedAgentId || 'private');
    const accessNs = getAccessNamespace(normalizedAgentId);

    let globalStore = null;
    if (targetScope === 'global') {
      globalStore = getGlobalStore({ createIfMissing: true });
      if (!globalStore) {
        return {
          error: 'Global memory layer is unavailable when an explicit DB override (SCOPEKEEP_DB/PERSYST_DB/SCOPEKEEP_USE_LEGACY_DB) is set without SCOPEKEEP_GLOBAL_DB.'
        };
      }
    }

    // Deduplication check (namespace-aware, within target layer)
    const existing = targetScope === 'global'
      ? globalStore.getMemoryByContent(redactedContent, namespace)
      : getMemoryByContent(redactedContent, namespace);
    if (existing) {
      if (targetScope === 'project') {
        const prov = getProvenance(existing.id);
        if (prov && (prov.source_id === 'antigravity-worker' || prov.source_id === 'user-dialogue') && normalizedAgentId) {
          try {
            stmts.updateProvenanceOwner.run(normalizedAgentId, existing.id);
            incrementAgentStat(normalizedAgentId, 'created');
          } catch (e) {
            console.error(`[scopekeep] Re-attribute provenance error: ${e.message}`);
          }
        }
        boostMemory(existing.id);
      } else {
        globalStore.boostMemory(existing.id);
      }
      recordTokenMetric({
        tool: 'dedup_prevented',
        agentId: normalizedAgentId,
        baselineTokens: estimateTokens(redactedContent),
        deliveredTokens: 0,
        duplicatesAvoided: 1
      });
      return {
        success: true,
        id: existing.id,
        scope: targetScope,
        ref: formatMemoryRef(targetScope, existing.id),
        mode: modeInfo.mode,
        namespace,
        message: `Memory #${existing.id} (${targetScope}:${existing.id}) already exists. Boosted importance.`
      };
    }

    const explicitAnchors = Array.isArray(anchors) ? anchors : (Array.isArray(file_paths) ? file_paths : null);
    const anchorResult = resolveCodeAnchors({
      explicitAnchors,
      content: redactedContent,
      projectRoot: WORKSPACE_ROOT,
      scope: targetScope
    });

    const provPayload = {
      source_type: normalizedAgentId ? 'agent' : 'manual',
      source_id: normalizedAgentId,
      confidence: 1.0
    };

    // Compute embedding before acquiring DB write lock so lock hold time stays minimal (#125)
    const embedding = precomputedEmbedding || await generateEmbedding(redactedContent);

    const id = targetScope === 'global'
      ? globalStore.insertMemoryWithVector(redactedContent, importance, provPayload, namespace, null, 3, anchorResult.json, embedding)
      : insertMemoryWithVector(redactedContent, importance, provPayload, namespace, null, 3, anchorResult.json, embedding);

    const newRef = formatMemoryRef(targetScope, id);

    // Feature 1: Invalidate search cache on write
    if (!deferSideEffects) {
      searchCache.invalidate();
      cachedCorpusSnapshot = null;
    }

    // Broadcast to SSE subscribers (HTTP gateway + SSE clients)
    memoryEventBus.emit('memory_added', {
      id,
      scope: targetScope,
      ref: newRef,
      content: redactedContent,
      namespace,
      source: normalizedAgentId || 'manual'
    });

    // Feature 2: Same-layer Contradiction Detection
    let contradictions = [];
    const autoMode = Boolean(
      auto_supersede ||
      isEnvEnabled('SCOPEKEEP_AUTO_SUPERSEDE')
    );
    const pendingContradictionWrites = [];
    const autoContradictionWrites = [];
    try {
      const similarHits = targetScope === 'global'
        ? globalStore.searchVector(embedding, 20, accessNs)
        : searchVector(embedding, 20, accessNs);

      for (const hit of similarHits) {
        const hitId = Number(hit.rowid);
        if (hitId === id) continue;

        const sim = Math.max(0, 1 - (hit.distance * hit.distance) / 2);
        if (sim > 0.50) {
          const existingMemory = targetScope === 'global'
            ? globalStore.getMemoryById(hitId, namespace)
            : getMemoryById(hitId, namespace);
          if (!existingMemory) continue;

          const jaccard = jaccardDistance(redactedContent, existingMemory.content);
          const ruleEval = evaluateContradictionPair(existingMemory.content, redactedContent, sim, 0.50);
          const shouldAutoSupersede = autoMode && ruleEval.contradicts;

          if (shouldAutoSupersede || ruleEval.contradicts || (sim > 0.70 && jaccard > 0 && jaccard < 0.65)) {
            const oldProv = targetScope === 'global' ? globalStore.getProvenance(hitId) : getProvenance(hitId);
            let oldReputation = 1.0;
            if (oldProv && oldProv.source_type === 'agent' && oldProv.source_id) {
              if (targetScope === 'global') {
                oldReputation = globalStore.getReputationScore(oldProv.source_id);
              } else {
                const agentRow = stmts.getReputationScore.get(oldProv.source_id, WORKSPACE_ID);
                if (agentRow) oldReputation = agentRow.reputation_score;
              }
            }

            let newReputation = 1.0;
            if (normalizedAgentId) {
              if (targetScope === 'global') {
                newReputation = globalStore.getReputationScore(normalizedAgentId);
              } else {
                const agentRow = stmts.getReputationScore.get(normalizedAgentId, WORKSPACE_ID);
                if (agentRow) newReputation = agentRow.reputation_score;
              }
            }

            const trustOld = (oldProv ? oldProv.confidence : 1.0) * oldReputation;
            const trustNew = 1.0 * newReputation;
            const isSelfUpdate = oldProv && oldProv.source_type === 'agent' && oldProv.source_id === normalizedAgentId;

            if (isSelfUpdate && !shouldAutoSupersede && !ruleEval.contradicts) {
              continue;
            }

            if (shouldAutoSupersede) {
              autoContradictionWrites.push([hitId, ruleEval.reason || 'Rule-based supersession']);
              contradictions.push({
                existing_scope: targetScope,
                existing_memory_id: hitId,
                existing_ref: formatMemoryRef(targetScope, hitId),
                new_ref: newRef,
                existing_content_preview: existingMemory.content.slice(0, 100),
                similarity: sim.toFixed(4),
                content_difference: jaccard.toFixed(4),
                rule: ruleEval.rule,
                reason: ruleEval.reason,
                suggested_resolution: 'superseded',
                status: 'superseded'
              });
            } else {
              if (ruleEval.contradicts) {
                pendingContradictionWrites.push([hitId, ruleEval.reason || 'Rule-based supersession']);
              }
              contradictions.push({
                existing_scope: targetScope,
                existing_memory_id: hitId,
                existing_ref: formatMemoryRef(targetScope, hitId),
                new_ref: newRef,
                existing_content_preview: existingMemory.content.slice(0, 100),
                similarity: sim.toFixed(4),
                content_difference: jaccard.toFixed(4),
                rule: ruleEval.rule,
                reason: ruleEval.reason,
                suggested_resolution: ruleEval.contradicts ? 'supersede' : (trustNew > trustOld ? 'prefer_new' : 'prefer_existing'),
                status: ruleEval.contradicts ? 'pending_review' : 'review_required'
              });
            }
          }
        }
      }
      // One transaction for all contradiction links from this write, instead of
      // a separate encrypted-DB commit/fsync per similar hit (#125/#126).
      if (pendingContradictionWrites.length || autoContradictionWrites.length) {
        const flush = () => {
          for (const [hitId, reason] of autoContradictionWrites) {
            if (targetScope === 'global') globalStore.logContradiction(hitId, id, reason);
            else logContradiction(hitId, id, reason);
          }
          for (const [hitId, reason] of pendingContradictionWrites) {
            if (targetScope === 'global') globalStore.logPendingContradiction(hitId, id, reason, 'pending_review');
            else logPendingContradiction(hitId, id, reason, 'pending_review');
          }
        };
        if (targetScope === 'global' && typeof globalStore.runInTransaction === 'function') {
          globalStore.runInTransaction(flush);
        } else if (targetScope !== 'global') {
          runInTransaction(flush);
        } else {
          flush();
        }
      }
    } catch (e) {
      console.error(`[scopekeep] Contradiction detection error: ${e.message}`);
    }

    // Cross-layer contradiction check (shared mode only; ALWAYS review_required, NEVER auto-supersedes)
    if (!modeInfo.sealed) {
      try {
        const otherScope = targetScope === 'project' ? 'global' : 'project';
        const otherGlobalStore = otherScope === 'global' ? getGlobalStore({ createIfMissing: false }) : null;
        if (otherScope === 'project' || otherGlobalStore) {
          const candidateMap = new Map();
          const otherVecHits = otherScope === 'global'
            ? otherGlobalStore.searchVector(embedding, 20, accessNs)
            : searchVector(embedding, 20, accessNs);
          for (const hit of otherVecHits) {
            const hitId = Number(hit.rowid);
            const sim = Math.max(0, 1 - (hit.distance * hit.distance) / 2);
            candidateMap.set(hitId, sim);
          }

          // Also include top FTS candidates so slim lightweight embeddings don't miss lexical conflicts
          const otherKwHits = otherScope === 'global'
            ? otherGlobalStore.searchKeyword(redactedContent, 10, accessNs)
            : searchKeyword(redactedContent, 10, accessNs);
          for (const hit of otherKwHits) {
            const hitId = Number(hit.id);
            if (!candidateMap.has(hitId)) candidateMap.set(hitId, 0.5);
          }

          for (const [hitId, sim] of candidateMap.entries()) {
            const otherMem = otherScope === 'global'
              ? otherGlobalStore.getMemoryById(hitId, accessNs)
              : getMemoryById(hitId, accessNs);
            if (!otherMem) continue;

            const jaccard = jaccardDistance(redactedContent, otherMem.content);
            if (jaccard === 0) continue; // Identical content is not a contradiction

            const ruleEval = evaluateContradictionPair(otherMem.content, redactedContent, 1.0, 0.0);
            const layerConflict = evaluateLayerConflict(
              otherScope === 'global' ? otherMem.content : redactedContent,
              otherScope === 'project' ? otherMem.content : redactedContent
            );

            if (ruleEval.contradicts || (layerConflict.conflicts && layerConflict.rule !== 'project_duplicate_override') || (sim > 0.70 && jaccard > 0 && jaccard < 0.65)) {
              contradictions.push({
                cross_layer: true,
                existing_scope: otherScope,
                existing_memory_id: hitId,
                existing_ref: formatMemoryRef(otherScope, hitId),
                new_scope: targetScope,
                new_ref: newRef,
                existing_content_preview: otherMem.content.slice(0, 100),
                similarity: sim.toFixed(4),
                content_difference: jaccard.toFixed(4),
                rule: ruleEval.rule || layerConflict.rule || 'cross_layer_conflict',
                reason: ruleEval.reason || layerConflict.reason || 'Conflicting memory in other layer (cross-layer writes never auto-supersede)',
                suggested_resolution: targetScope === 'project' ? 'project_overrides_global' : 'review_required',
                status: 'review_required'
              });
            }
          }
        }
      } catch (e) {
        console.error(`[scopekeep] Cross-layer contradiction check error: ${e.message}`);
      }
    }

    const result = {
      success: true,
      id,
      scope: targetScope,
      ref: newRef,
      mode: modeInfo.mode,
      namespace,
      message: `Memory #${id} stored (${newRef})`,
      ...(anchorResult.anchors.length > 0 ? { anchors: anchorResult.anchors.map(a => a.path) } : {}),
      ...(anchorResult.warnings.length > 0 ? { anchor_warnings: anchorResult.warnings } : {})
    };
    if (contradictions.length > 0) {
      result.contradictions_detected = contradictions;
      const supersededCount = contradictions.filter(c => c.status === 'superseded').length;
      const reviewCount = contradictions.filter(c => c.status === 'review_required').length;
      if (supersededCount > 0) {
        const archivedTokens = contradictions
          .filter(c => c.status === 'superseded')
          .reduce((acc, c) => acc + Math.max(15, estimateTokens(c.existing_content_preview || '')), 0);
        recordTokenMetric({
          tool: 'supersession_filtered',
          agentId: normalizedAgentId,
          baselineTokens: archivedTokens,
          deliveredTokens: 0,
          staleFiltered: supersededCount
        });
        result.message = reviewCount > 0
          ? `Memory #${id} stored (${newRef}). Automatically superseded ${supersededCount} same-layer record(s) and flagged ${reviewCount} review proposal(s).`
          : `Memory #${id} stored (${newRef}). Automatically superseded ${supersededCount} outdated memory record(s).`;
      } else {
        result.message = `Memory #${id} stored (${newRef}). Detected ${contradictions.length} possible contradiction(s); no memory was archived automatically.`;
      }
    }

    if (targetScope === 'project' && !deferSideEffects) {
      scheduleWorkspaceRulesUpdate(WORKSPACE_ROOT);
    }
    return result;
  } catch (err) {
    return { error: err.message };
  }
}

/**
 * Batch-embed and store multiple memories in a single SQLite transaction per
 * target layer, preserving redaction, dedup, code anchors, and contradiction checks (#125).
 */
export async function addMemoriesBatch(items, defaults = {}) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const modeInfo = resolveWorkspaceMode();

  // Step 1: Pre-redact & compute embeddings in a single batch call before opening DB transaction
  const prepared = items.map(item => {
    const rawContent = typeof item === 'string' ? item : item.content;
    const sanitized = scanAndSanitize(rawContent);
    const redactedContent = redactSecrets(sanitized.sanitizedText);
    return {
      ...defaults,
      ...(typeof item === 'string' ? { content: item } : item),
      _redacted: redactedContent
    };
  });

  const embeddings = await generateEmbeddingsBatch(prepared.map(p => p._redacted));

  // Step 2: Execute writes inside a single transaction per layer to avoid N fsyncs/lock cycles
  const results = new Array(prepared.length);
  const projectIndices = [];
  const globalIndices = [];
  for (let i = 0; i < prepared.length; i++) {
    const scope = String(prepared[i].scope || 'project').trim().toLowerCase();
    if (scope === 'global' && !modeInfo.sealed) globalIndices.push(i);
    else projectIndices.push(i);
  }

  const runBatchForIndices = async (indices, txRunner) => {
    if (indices.length === 0) return;
    // All embeddings are precomputed synchronously available; execute inside one transaction
    const execItems = () => {
      for (const idx of indices) {
        const p = prepared[idx];
        // Note: addMemoryInternal is async only for generateEmbedding, which is already resolved via precomputedEmbedding.
        results[idx] = addMemoryInternal({
          content: p.content,
          importance: p.importance,
          agent_id: p.agent_id,
          session_id: p.session_id,
          shared: p.shared !== undefined ? p.shared : true,
          scope: p.scope || 'project',
          auto_supersede: p.auto_supersede,
          anchors: p.anchors,
          file_paths: p.file_paths,
          precomputedEmbedding: embeddings[idx],
          deferSideEffects: true
        });
      }
    };
    txRunner(execItems);
    for (const idx of indices) {
      results[idx] = await results[idx];
    }
  };

  if (projectIndices.length > 0) {
    await runBatchForIndices(projectIndices, runInTransaction);
  }
  if (globalIndices.length > 0) {
    const gs = getGlobalStore({ createIfMissing: true });
    if (gs && typeof gs.runInTransaction === 'function') {
      await runBatchForIndices(globalIndices, gs.runInTransaction);
    } else {
      for (const idx of globalIndices) {
        const p = prepared[idx];
        results[idx] = await addMemoryInternal({
          content: p.content,
          importance: p.importance,
          agent_id: p.agent_id,
          session_id: p.session_id,
          shared: p.shared !== undefined ? p.shared : true,
          scope: p.scope || 'project',
          auto_supersede: p.auto_supersede,
          anchors: p.anchors,
          file_paths: p.file_paths,
          precomputedEmbedding: embeddings[idx],
          deferSideEffects: true
        });
      }
    }
  }

  searchCache.invalidate();
  cachedCorpusSnapshot = null;
  if (projectIndices.length > 0) {
    scheduleWorkspaceRulesUpdate(WORKSPACE_ROOT);
  }
  return results;
}

const toolHandlers = new Map();
const toolMetadata = new Map();

const READ_ONLY_TOOLS = new Set([
  'search_memories',
  'get_memory',
  'get_recent_memories',
  'get_memories_as_of',
  'get_important_memories',
  'search_by_entity',
  'get_memory_history',
  'get_relationships',
  'get_memory_versions',
  'get_agent_stats',
  'export_audit_log',
  'verify_attestation',
  'get_file_history',
  'get_optimized_context',
  'consolidate_memories',
  'get_token_savings'
]);

const DESTRUCTIVE_TOOLS = new Set(['delete_memory', 'delete_entity']);

function getToolAnnotations(name) {
  const readOnly = READ_ONLY_TOOLS.has(name);
  const destructive = DESTRUCTIVE_TOOLS.has(name);
  return {
    readOnlyHint: readOnly,
    destructiveHint: destructive,
    idempotentHint: readOnly || destructive,
    openWorldHint: false
  };
}

/**
 * Programmatically execute any registered MCP tool.
 * Used by the HTTP Gateway server and compact router to invoke tool handlers.
 */
export async function executeToolInternal(name, args = {}) {
  const handler = toolHandlers.get(name);
  if (!handler) {
    throw new Error(`Tool ${name} not found`);
  }
  const meta = toolMetadata.get(name);
  if (meta?.schema) {
    const parsed = meta.schema.safeParse(args || {});
    if (!parsed.success) {
      const issues = parsed.error.issues.map(i => `${i.path.join('.') || 'args'}: ${i.message}`).join('; ');
      throw new Error(`Invalid arguments for ${name}: ${issues}`);
    }
    return await handler(parsed.data);
  }
  return await handler(args || {});
}

/**
 * Register MCP tools on the server.
 * - `core` (default): exposes the 8 everyday tools directly (`CORE_PROFILE_TOOLS`,
 *   no router) for ~65-75% lower per-turn schema token overhead.
 * - `full` (`--profile full` / `SCOPEKEEP_TOOL_PROFILE=full`): exposes all 23 tools directly.
 * - `compact` (`--profile compact` / `--compact` / `SCOPEKEEP_TOOLSET=compact`): exposes
 *   the 5 legacy compact tools plus the `scopekeep_advanced` router (6 tools total).
 *
 * All 23 internal handlers remain populated for `executeToolInternal()` and the HTTP gateway.
 *
 * @param {McpServer} server - The MCP server instance
 * @param {{ mode?: 'core' | 'full' | 'compact', argv?: string[], env?: Record<string, string | undefined> }} [options]
 * @returns {number} The total count of MCP-exposed tools
 */
export function registerTools(server, options = {}) {
  const mode = resolveToolsetMode(options.mode, { argv: options.argv, env: options.env });
  let count = 0;
  const advancedOrder = [];
  const originalTool = server.tool.bind(server);
  server.tool = (...args) => {
    const name = args[0];
    const description = typeof args[1] === 'string' ? args[1] : '';
    const schemaShape = args.length >= 4 && args[2] && typeof args[2] === 'object' ? args[2] : {};
    const handler = args[args.length - 1];
    if (typeof handler === 'function') {
      toolHandlers.set(name, handler);
      toolMetadata.set(name, {
        description,
        schema: z.object(schemaShape),
        paramKeys: Object.keys(schemaShape)
      });
    }
    if (mode === 'core') {
      if (!CORE_PROFILE_TOOLS.has(name)) {
        return;
      }
      const lean = applyCoreLeanMetadata(name, description, schemaShape);
      originalTool(
        name,
        lean.description,
        lean.schemaShape,
        getToolAnnotations(name),
        handler
      );
      count++;
      return;
    }
    if (mode === 'compact' && !COMPACT_CORE_TOOLS.has(name)) {
      advancedOrder.push(name);
      return;
    }
    originalTool(
      ...args.slice(0, -1),
      getToolAnnotations(name),
      handler
    );
    count++;
  };

  // ============================================================
  // CORE TOOLS
  // ============================================================

  // 1. ADD MEMORY
  server.tool(
    'add_memory',
    'Store a new memory. CRITICAL: Call this tool proactively to store important milestones, architectural decisions, and explicit user preferences. Always specify your agent name as agent_id to support namespace isolation. Use scope="project" (default) for repo-specific facts and scope="global" for personal cross-repo preferences (disabled in sealed workspaces).',
    {
      content: z.string().describe('The memory content to store'),
      importance: z.number().min(0).max(1).default(1.0).describe('Importance score from 0 (low) to 1 (high)'),
      agent_id: z.string().optional().describe('Agent ID for provenance tracking and namespace isolation'),
      session_id: z.string().optional().describe('Session ID'),
      shared: z.boolean().default(true).describe('If true, memory is visible to all agents in the layer. If false, only visible to this agent.'),
      scope: z.enum(['project', 'global']).optional().default('project').describe('Storage layer: "project" (default, repo-scoped) or "global" (user preferences shared across non-sealed repos)'),
      auto_supersede: z.boolean().optional().describe('If true, automatically closes valid_until on older same-layer memories superseded by Stage-1/Stage-2 contradiction rules (never auto-supersedes across layers).'),
      anchors: z.array(z.string()).optional().describe('Optional repo-relative file paths to anchor this memory for staleness detection (max 10)'),
      file_paths: z.array(z.string()).optional().describe('Alias for anchors: optional repo-relative file paths for staleness detection (max 10)')
    },
    async ({ content, importance, agent_id, session_id, shared, scope, auto_supersede, anchors, file_paths }) => {
      const res = await addMemoryInternal({ content, importance, agent_id, session_id, shared, scope, auto_supersede, anchors, file_paths });
      if (res.error) {
        return text({ error: res.error });
      }
      return text(res);
    }
  );

  // 1b. SAVE CONVERSATION INSIGHTS (Claude Desktop & IDE Chat Insight Extractor)
  server.tool(
    'save_conversation_insights',
    'AUTO-SAVE: call this proactively, without being asked, whenever the user states or confirms a durable decision, rule, config value, preference, or stack/architecture fact. Pass concise prefixed sentences (Decision:/Rule:/Config:/Preference:/Stack:). In shared mode, Preference: routes to global scope unless scope is specified; everything else (and all writes in sealed mode) routes to project scope. Never include secrets.',
    {
      insights: z.array(z.string()).optional().describe('List of concise insight statements distilled from the conversation (e.g. ["Decision: Migrated frontend from Vue 3 to React 19", "Preference: Always run tests before commit"])'),
      conversation_text: z.string().optional().describe('Optional raw conversation transcript/turn to extract insights from heuristically when explicit insights array is not provided'),
      agent_id: z.string().default('claude-desktop').describe('Agent identifier storing the insights'),
      session_id: z.string().optional().describe('Conversation or session ID'),
      scope: z.enum(['project', 'global']).optional().describe('Optional explicit layer override ("project" or "global"). Omit to route Preference: to global (shared mode) and everything else to project.'),
      auto_supersede: z.boolean().default(true).describe('Automatically close validity intervals of superseded older same-layer facts'),
      anchors: z.array(z.string()).optional().describe('Optional repo-relative file paths to anchor saved technical insights for staleness detection (max 10)'),
      file_paths: z.array(z.string()).optional().describe('Alias for anchors: optional repo-relative file paths (max 10)')
    },
    async ({ insights, conversation_text, agent_id, session_id, scope, auto_supersede, anchors, file_paths }) => {
      try {
        const modeInfo = resolveWorkspaceMode();
        if (scope === 'global' && modeInfo.sealed) {
          assertGlobalAllowed('write global insights');
        }

        const candidateInsights = [];
        if (Array.isArray(insights)) {
          for (const item of insights) {
            if (typeof item === 'string' && item.trim()) {
              candidateInsights.push({ content: item.trim(), importance: 0.9, inferred: false });
            }
          }
        }
        if (conversation_text && typeof conversation_text === 'string' && conversation_text.trim()) {
          const extracted = extractHeuristic(conversation_text);
          for (const fact of extracted) {
            candidateInsights.push({ content: fact.content, importance: fact.confidence || 0.85, inferred: true });
          }
          if (candidateInsights.length === 0 && conversation_text.trim().length <= 500) {
            candidateInsights.push({ content: `Note: ${conversation_text.trim()}`, importance: 0.8, inferred: true });
          }
        }

        if (candidateInsights.length === 0) {
          return text({ error: 'Provide either non-empty insights[] or extractable conversation_text.' });
        }

        const batchInputs = candidateInsights.map(item => ({
          content: item.content,
          importance: item.importance,
          agent_id,
          session_id,
          shared: true,
          scope: detectInsightScope(item.content, scope || null, modeInfo.sealed, { inferred: item.inferred }),
          auto_supersede,
          anchors,
          file_paths
        }));
        const batchResults = await addMemoriesBatch(batchInputs);

        const stored = [];
        const superseded = [];
        const review_proposals = [];
        const anchor_warnings = [];
        for (let i = 0; i < batchResults.length; i++) {
          const item = candidateInsights[i];
          const res = batchResults[i];
          if (res && !res.error) {
            stored.push({
              id: res.id,
              scope: res.scope,
              ref: res.ref,
              content: item.content,
              message: res.message,
              ...(res.anchors ? { anchors: res.anchors } : {})
            });
            for (const c of res.contradictions_detected || []) {
              if (c.status === 'superseded') superseded.push(c);
              else if (c.status === 'review_required') review_proposals.push(c);
            }
            if (Array.isArray(res.anchor_warnings)) {
              anchor_warnings.push(...res.anchor_warnings);
            }
          }
        }

        return text({
          success: true,
          mode: modeInfo.mode,
          stored_count: stored.length,
          superseded_count: superseded.length,
          stored,
          superseded,
          ...(review_proposals.length > 0 ? { review_proposals } : {}),
          ...(anchor_warnings.length > 0 ? { anchor_warnings } : {})
        });
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 2. SEARCH MEMORIES
  server.tool(
    'search_memories',
    'AUTO-RECALL: call this proactively, without being asked, at the start of any task or question about the user\'s project, stack, config, or past decisions. Returns only current (non-superseded) memories via hybrid keyword + semantic search with cryptographic attestation. In shared mode, scope="auto" merges project + global (project wins on conflict); in sealed mode, reads stay strictly inside the project layer.',
    {
      query: z.string().describe('What to search for'),
      limit: z.number().int().min(1).default(5).describe('Max results (default: 5)'),
      agent_id: z.string().optional().describe('Agent ID — filters results to this agent\'s namespace + shared'),
      session_id: z.string().optional().describe('Session ID'),
      scope: z.enum(['auto', 'project', 'global']).optional().default('auto').describe('Retrieval scope: "auto" (project + global in shared mode, project-only in sealed mode), "project", or "global"'),
      mode: z.enum(['hybrid', 'rrf', 'bm25', 'vector']).optional().describe('Retrieval mode: hybrid (default), rrf (Reciprocal Rank Fusion k=60), bm25, or vector'),
      verbose: z.boolean().optional().default(false).describe('Return full metadata, overridden global entries, and full attestation object (default: false for compact token-saving payload)')
    },
    async ({ query, limit, agent_id, session_id, scope = 'auto', mode, verbose = false }) => {
      try {
        const namespace = getAccessNamespace(agent_id);
        const searchModeEnv = process.env.SCOPEKEEP_SEARCH_MODE || process.env.PERSYST_SEARCH_MODE;
        const activeMode = mode || (searchModeEnv === 'rrf' ? 'rrf' : 'hybrid');
        const results = activeMode === 'hybrid'
          ? await searchHybrid(query, limit, agent_id, session_id, namespace, false, scope)
          : await searchRRF(query, limit, { mode: activeMode, k: 60, namespace, agentId: agent_id, sessionId: session_id, scope });

        if (results && results.length > 0) {
          memoryEventBus.emit('memory_retrieved', {
            tool: 'search_memories',
            query,
            count: results.length,
            agent_id: agent_id || 'unknown',
            namespace: namespace || 'shared',
            memory_ids: results.map(r => r.id),
            memory_refs: results.map(r => r.ref)
          });
        }

        const workspaceMode = results.mode || resolveWorkspaceMode().mode;
        const overriddenGlobal = results.overridden_global || [];

        const verbosePayload = {
          results,
          count: results.length,
          mode: workspaceMode,
          namespace: namespace || 'shared',
          ...(overriddenGlobal.length > 0 ? { overridden_global: overriddenGlobal } : {}),
          attestation: results.attestation,
          reminder: SAVE_REMINDER
        };

        const payload = verbose ? verbosePayload : {
          results: results.map(r => {
            const itemScope = r.scope || 'project';
            const item = {
              id: r.id,
              scope: itemScope,
              ref: r.ref || formatMemoryRef(itemScope, r.id),
              content: r.content,
              score: r.rrf_score ?? r.hybrid_score ?? r.similarity ?? 0,
              importance_score: r.importance_score
            };
            if (r.similarity !== undefined) item.similarity = r.similarity;
            if (r.reputation_warning) item.reputation_warning = true;
            if (r.provenance?.source_id) item.source = `${r.provenance.source_type || 'agent'}:${r.provenance.source_id}`;
            if (r.stale) item.stale = true;
            if (r.stale_reason) item.stale_reason = r.stale_reason;
            if (r.stale_paths) item.stale_paths = r.stale_paths;
            if (r.skipped_paths) item.skipped_paths = r.skipped_paths;
            if (r.supersession_status) item.supersession_status = r.supersession_status;
            if (r.pending_review) item.pending_review = true;
            if (r.superseded) item.superseded = true;
            if (r.superseded_by != null) item.superseded_by = r.superseded_by;
            if (r.superseded_by_ref) item.superseded_by_ref = r.superseded_by_ref;
            return item;
          }),
          count: results.length,
          mode: workspaceMode,
          namespace: namespace || 'shared',
          attestation: results.attestation
            ? {
                attestation_id: results.attestation.attestation_id,
                mode: results.attestation.workspace_mode || workspaceMode,
                signature: results.attestation.signature
              }
            : null
        };

        const { corpusStats, archivedRow } = getCachedCorpusStats();
        const archivedCount = Number(archivedRow?.c || 0);
        const totalCorpusTokens = corpusStats.raw_tokens_exact + Math.ceil(Number(archivedRow?.ch || 0) / 4);
        const deliveredTokens = estimateTokens(JSON.stringify(payload));
        const legacyTokens = estimateTokens(JSON.stringify(verbosePayload, null, 2));
        const wireSaved = Math.max(0, legacyTokens - deliveredTokens);
        const metric = recordTokenMetric({
          tool: 'search_memories',
          agentId: agent_id,
          baselineTokens: totalCorpusTokens,
          deliveredTokens,
          wireSavedTokens: wireSaved,
          memoriesTotal: corpusStats.memory_count + archivedCount,
          memoriesDelivered: results.length,
          staleFiltered: archivedCount
        });
        if (!verbose) {
          payload.token_savings = {
            delivered: metric.delivered_tokens,
            saved: metric.saved_tokens,
            wire_saved: wireSaved
          };
        }

        return text(payload);
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 3. GET MEMORY
  server.tool(
    'get_memory',
    'Get a specific memory by its ref ("project:<id>" or "global:<id>") or numeric ID (+ optional scope, defaulting to project). Boosts its importance automatically.',
    {
      id: z.number().optional().describe('Memory ID to retrieve (bare id defaults to project scope)'),
      ref: z.string().optional().describe('Scoped memory reference ("project:<id>" or "global:<id>")'),
      scope: z.enum(['project', 'global']).optional().describe('Memory layer when passing numeric id (default: "project")'),
      agent_id: z.string().optional().describe('Agent ID — restricts access to this agent\'s namespace + shared')
    },
    async ({ id, ref, scope, agent_id }) => {
      try {
        const target = parseMemoryRef(ref, id, scope);
        if (target.scope === 'global') {
          assertGlobalAllowed('read global memories');
        }
        const namespace = getAccessNamespace(agent_id);
        let memory = null;
        if (target.scope === 'global') {
          const globalStore = getGlobalStore({ createIfMissing: false });
          memory = globalStore ? globalStore.getMemory(target.id, namespace) : null;
        } else {
          memory = decorateMemory(getMemory(target.id, namespace), 'project');
        }
        if (!memory) return text({ error: `Memory ${target.ref} not found` });

        const annotated = annotateStaleness(memory, WORKSPACE_ROOT);

        memoryEventBus.emit('memory_retrieved', {
          tool: 'get_memory',
          query: target.ref,
          count: 1,
          agent_id: agent_id || 'unknown',
          namespace: annotated.namespace || 'shared',
          memory_ids: [target.id],
          memory_refs: [target.ref]
        });

        return text(annotated);
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 4. UPDATE MEMORY
  server.tool(
    'update_memory',
    'Update the content of an existing memory by ref ("project:<id>" / "global:<id>") or numeric ID (+ optional scope). Archives the old content and saves the new version in the same layer.',
    {
      id: z.number().optional().describe('Memory ID to update (bare id defaults to project scope)'),
      ref: z.string().optional().describe('Scoped memory reference ("project:<id>" or "global:<id>")'),
      scope: z.enum(['project', 'global']).optional().describe('Memory layer when passing numeric id (default: "project")'),
      content: z.string().describe('New memory content'),
      agent_id: z.string().optional().describe('Agent ID making this update'),
      anchors: z.array(z.string()).optional().describe('Optional repo-relative file paths to re-anchor this memory against current files; omit to preserve existing anchors unchanged'),
      file_paths: z.array(z.string()).optional().describe('Alias for anchors: optional repo-relative file paths')
    },
    async ({ id, ref, scope, content, agent_id, anchors, file_paths }) => {
      try {
        const target = parseMemoryRef(ref, id, scope);
        if (target.scope === 'global') {
          assertGlobalAllowed('update global memories');
        }
        const normalizedAgentId = agent_id ? agent_id.toLowerCase() : null;

        const sanitized = scanAndSanitize(content);
        const redactedContent = redactSecrets(sanitized.sanitizedText);

        const validation = validateMemoryContent(redactedContent);
        if (!validation.valid) {
          return text({ error: validation.error });
        }

        const namespace = getAccessNamespace(normalizedAgentId);
        let oldMemory = null;
        let globalStore = null;
        if (target.scope === 'global') {
          globalStore = getGlobalStore({ createIfMissing: false });
          oldMemory = globalStore ? globalStore.getMemory(target.id, namespace) : null;
        } else {
          oldMemory = getMemory(target.id, namespace);
        }
        if (!oldMemory) return text({ error: `Memory ${target.ref} not found` });

        // Re-anchor ONLY when new anchors are explicitly provided; otherwise carry old anchors forward unchanged
        const hasNewAnchors = anchors !== undefined || file_paths !== undefined;
        let nextAnchorsJson = oldMemory.code_anchors || null;
        let anchorWarnings = [];
        let reanchoredPaths = [];
        if (hasNewAnchors) {
          const requestedAnchors = anchors !== undefined ? anchors : file_paths;
          if (Array.isArray(requestedAnchors) && requestedAnchors.length > 0) {
            const anchorRes = resolveCodeAnchors({
              explicitAnchors: requestedAnchors,
              content: redactedContent,
              projectRoot: WORKSPACE_ROOT,
              scope: target.scope
            });
            nextAnchorsJson = anchorRes.json;
            anchorWarnings = anchorRes.warnings;
            reanchoredPaths = anchorRes.anchors.map(a => a.path);
          } else {
            nextAnchorsJson = null;
          }
        }

        const oldProv = target.scope === 'global'
          ? globalStore.getProvenance(target.id)
          : getProvenance(target.id);
        const resolvedAgentId = normalizedAgentId || (oldProv && oldProv.source_type === 'agent' ? oldProv.source_id : null);

        const provPayload = {
          source_type: resolvedAgentId ? 'agent' : 'manual',
          source_id: resolvedAgentId,
          confidence: 1.0
        };

        const newId = target.scope === 'global'
          ? globalStore.insertMemory(redactedContent, oldMemory.importance_score, provPayload, oldMemory.namespace || 'shared', target.id, 3, nextAnchorsJson)
          : insertMemory(redactedContent, oldMemory.importance_score, provPayload, oldMemory.namespace || 'shared', target.id, 3, nextAnchorsJson);

        const embedding = await generateEmbedding(redactedContent);
        if (target.scope === 'global') {
          globalStore.insertVector(newId, embedding);
          globalStore.logContradiction(target.id, newId, 'Content updated via update_memory');
        } else {
          insertVector(newId, embedding);
          logContradiction(target.id, newId, 'Content updated via update_memory');
        }

        searchCache.invalidate();

        const newRef = formatMemoryRef(target.scope, newId);
        memoryEventBus.emit('memory_updated', {
          old_id: target.id,
          new_id: newId,
          scope: target.scope,
          old_ref: target.ref,
          new_ref: newRef,
          namespace: oldMemory.namespace || 'shared'
        });

        return text({
          success: true,
          id: newId,
          scope: target.scope,
          ref: newRef,
          message: `Memory ${target.ref} updated. New version stored as ${newRef}`,
          ...(reanchoredPaths.length > 0 ? { anchors: reanchoredPaths } : {}),
          ...(anchorWarnings.length > 0 ? { anchor_warnings: anchorWarnings } : {})
        });
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 5. DELETE MEMORY
  server.tool(
    'delete_memory',
    'Permanently delete a memory by ref ("project:<id>" / "global:<id>") or numeric ID (+ optional scope).',
    {
      id: z.number().optional().describe('Memory ID to delete (bare id defaults to project scope)'),
      ref: z.string().optional().describe('Scoped memory reference ("project:<id>" or "global:<id>")'),
      scope: z.enum(['project', 'global']).optional().describe('Memory layer when passing numeric id (default: "project")'),
      agent_id: z.string().optional().describe('Agent ID — restricts deletion to this agent\'s namespace + shared')
    },
    async ({ id, ref, scope, agent_id }) => {
      try {
        const target = parseMemoryRef(ref, id, scope);
        if (target.scope === 'global') {
          assertGlobalAllowed('delete global memories');
        }
        const namespace = getAccessNamespace(agent_id);
        let memory = null;
        let deleted = false;
        if (target.scope === 'global') {
          const globalStore = getGlobalStore({ createIfMissing: false });
          memory = globalStore ? globalStore.getMemory(target.id, namespace) : null;
          deleted = memory ? globalStore.deleteMemory(target.id, namespace) : false;
        } else {
          memory = getMemory(target.id, namespace);
          deleted = memory ? deleteMemory(target.id, namespace) : false;
        }
        if (!memory || !deleted) return text({ error: `Memory ${target.ref} not found` });

        searchCache.invalidate();

        memoryEventBus.emit('memory_deleted', {
          id: target.id,
          scope: target.scope,
          ref: target.ref,
          namespace: memory.namespace || 'shared'
        });

        return text({
          success: true,
          id: target.id,
          scope: target.scope,
          ref: target.ref,
          message: `Memory ${target.ref} deleted`
        });
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 6. GET RECENT MEMORIES
  server.tool(
    'get_recent_memories',
    'Get the most recently created memories, newest first. Filtered by agent namespace if agent_id is provided. Defaults to scope="auto" (project + global in shared mode, with project winning on conflict; project-only in sealed mode).',
    {
      limit: z.number().int().min(1).default(10).describe('How many to return (default: 10)'),
      agent_id: z.string().optional().describe('Agent ID — filters to this agent\'s namespace + shared'),
      scope: z.enum(['auto', 'project', 'global']).optional().default('auto').describe('Memory scope: "auto" (default), "project", or "global"'),
      verbose: z.boolean().optional().default(false).describe('Include overridden global entries when project memories take precedence (default: false)')
    },
    async ({ limit, agent_id, scope = 'auto', verbose = false }) => {
      try {
        const { modeInfo, effectiveScope } = resolveReadScope(scope, 'read recent global memories');
        const namespace = getAccessNamespace(agent_id);
        const projectRows = (effectiveScope === 'project' || effectiveScope === 'auto')
          ? getRecentMemories(limit, namespace).map(m => decorateMemory(m, 'project'))
          : [];
        const globalStore = (effectiveScope === 'global' || effectiveScope === 'auto')
          ? getGlobalStore({ createIfMissing: false })
          : null;
        const globalRows = globalStore ? globalStore.getRecentMemories(limit, namespace) : [];

        let activeGlobal = globalRows;
        let overriddenGlobal = [];
        if (effectiveScope === 'auto' && globalRows.length > 0) {
          const projectPrecedencePool = projectRows.length < limit
            ? projectRows
            : getRecentMemories(Math.max(limit, 500), namespace).map(m => decorateMemory(m, 'project'));
          ({ activeGlobal, overriddenGlobal } = applyProjectOverGlobalPrecedence(projectPrecedencePool, globalRows));
        }

        const memories = annotateStalenessList(
          [...projectRows, ...activeGlobal]
            .sort((a, b) => (Number(b.created_at || 0) - Number(a.created_at || 0)) || (Number(b.id) - Number(a.id)))
            .slice(0, limit),
          WORKSPACE_ROOT
        );

        return text({
          memories,
          count: memories.length,
          mode: modeInfo.mode,
          namespace: namespace || 'shared',
          ...(verbose && overriddenGlobal.length > 0 ? { overridden_global: overriddenGlobal } : {})
        });
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 6b. GET MEMORIES AS OF A HISTORICAL INSTANT
  server.tool(
    'get_memories_as_of',
    'Reconstruct the memories that were valid and known at a specific time. Useful for incident review, audits, and explaining which context an agent could have used.',
    {
      as_of: z.union([z.string(), z.number()]).describe('ISO-8601 date or Unix timestamp (seconds or milliseconds)'),
      limit: z.number().int().min(1).max(500).default(50).describe('How many memories to return (default: 50, max: 500)'),
      agent_id: z.string().optional().describe('Agent ID — filters to this agent\'s namespace + shared'),
      scope: z.enum(['auto', 'project', 'global']).optional().default('auto').describe('Memory scope: "auto" (default), "project", or "global"'),
      verbose: z.boolean().optional().default(false).describe('Include overridden global entries when project memories take precedence (default: false)')
    },
    async ({ as_of, limit, agent_id, scope = 'auto', verbose = false }) => {
      try {
        const { modeInfo, effectiveScope } = resolveReadScope(scope, 'read historical global memories');
        const timestamp = parseAsOfTimestamp(as_of);
        const namespace = getAccessNamespace(agent_id);
        const projectRows = (effectiveScope === 'project' || effectiveScope === 'auto')
          ? getMemoriesAsOf(timestamp, limit, namespace).map(m => decorateMemory(m, 'project'))
          : [];
        const globalStore = (effectiveScope === 'global' || effectiveScope === 'auto')
          ? getGlobalStore({ createIfMissing: false })
          : null;
        const globalRows = globalStore ? globalStore.getMemoriesAsOf(timestamp, limit, namespace) : [];

        let activeGlobal = globalRows;
        let overriddenGlobal = [];
        if (effectiveScope === 'auto' && globalRows.length > 0) {
          const projectPrecedencePool = projectRows.length < limit
            ? projectRows
            : getMemoriesAsOf(timestamp, Math.max(limit, 500), namespace).map(m => decorateMemory(m, 'project'));
          ({ activeGlobal, overriddenGlobal } = applyProjectOverGlobalPrecedence(projectPrecedencePool, globalRows));
        }

        const memories = annotateStalenessList(
          [...projectRows, ...activeGlobal]
            .sort((a, b) => (Number(b.valid_from || 0) - Number(a.valid_from || 0)) || (Number(b.id) - Number(a.id)))
            .slice(0, limit),
          WORKSPACE_ROOT
        );

        return text({
          memories,
          count: memories.length,
          mode: modeInfo.mode,
          as_of: new Date(timestamp).toISOString(),
          as_of_unix_ms: timestamp,
          namespace: namespace || 'shared',
          ...(verbose && overriddenGlobal.length > 0 ? { overridden_global: overriddenGlobal } : {})
        });
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 7. GET IMPORTANT MEMORIES
  server.tool(
    'get_important_memories',
    'Get memories ranked by importance score, highest first. Filtered by agent namespace if agent_id is provided. Defaults to scope="auto" (project wins on conflict in shared mode; project-only in sealed mode).',
    {
      limit: z.number().int().min(1).default(10).describe('How many to return (default: 10)'),
      agent_id: z.string().optional().describe('Agent ID — filters to this agent\'s namespace + shared'),
      scope: z.enum(['auto', 'project', 'global']).optional().default('auto').describe('Memory scope: "auto" (default), "project", or "global"'),
      verbose: z.boolean().optional().default(false).describe('Include overridden global entries when project memories take precedence (default: false)')
    },
    async ({ limit, agent_id, scope = 'auto', verbose = false }) => {
      try {
        const { modeInfo, effectiveScope } = resolveReadScope(scope, 'read important global memories');
        const namespace = getAccessNamespace(agent_id);
        const projectRows = (effectiveScope === 'project' || effectiveScope === 'auto')
          ? getImportantMemories(limit, namespace).map(m => decorateMemory(m, 'project'))
          : [];
        const globalStore = (effectiveScope === 'global' || effectiveScope === 'auto')
          ? getGlobalStore({ createIfMissing: false })
          : null;
        const globalRows = globalStore ? globalStore.getImportantMemories(limit, namespace) : [];

        let activeGlobal = globalRows;
        let overriddenGlobal = [];
        if (effectiveScope === 'auto' && globalRows.length > 0) {
          const projectPrecedencePool = projectRows.length < limit
            ? projectRows
            : getImportantMemories(Math.max(limit, 500), namespace).map(m => decorateMemory(m, 'project'));
          ({ activeGlobal, overriddenGlobal } = applyProjectOverGlobalPrecedence(projectPrecedencePool, globalRows));
        }

        const memories = annotateStalenessList(
          [...projectRows, ...activeGlobal]
            .sort((a, b) => (Number(b.importance_score || 0) - Number(a.importance_score || 0)) || (Number(b.created_at || 0) - Number(a.created_at || 0)))
            .slice(0, limit),
          WORKSPACE_ROOT
        );

        return text({
          memories,
          count: memories.length,
          mode: modeInfo.mode,
          namespace: namespace || 'shared',
          ...(verbose && overriddenGlobal.length > 0 ? { overridden_global: overriddenGlobal } : {})
        });
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 8. INGEST GIT COMMITS
  server.tool(
    'ingest_git_commits',
    'Import recent git commits, parse PR/file links, and categorize decisions.',
    {
      repo_path: z.string().describe('Absolute path to the git repository'),
      count: z.number().default(20).describe('Number of recent commits to import (default: 20)')
    },
    async ({ repo_path, count }) => {
      try {
        const scopedRepoPath = assertWorkspacePath(repo_path);
        const commits = await getRecentCommits(scopedRepoPath, count);
        let added = 0;
        let skipped = 0;

        for (const commit of commits) {
          const hashPrefix = commit.hash.slice(0, 7);
          // Bug 1 fix: use LIKE-based query for hash prefix matching
          if (memoryExistsByHashPrefix(`[${hashPrefix}]%`)) {
            skipped++;
            continue;
          }

          // Insert memory with provenance
          const id = insertMemory(commit.fullText, commit.importance, {
            source_type: 'git',
            source_id: commit.hash,
            confidence: 0.8
          }, process.env.SCOPEKEEP_PROJECT || process.env.PERSYST_PROJECT || 'shared');

          const embedding = await generateEmbedding(commit.fullText);
          insertVector(id, embedding);

          // Link Author
          const authorId = insertEntity(commit.author, 'person');
          if (authorId) {
            insertEdge(authorId, id, 'authored', 'entity', 'memory');
          }

          // Link Files Touched
          for (const file of commit.files) {
            const fileId = insertEntity(file, 'file');
            if (fileId) {
              insertEdge(fileId, id, 'touches', 'entity', 'memory');
            }
          }

          added++;
        }

        // Feature 1: Invalidate search cache after git ingestion
        if (added > 0) searchCache.invalidate();

        return text({
          success: true,
          added,
          skipped,
          total_commits: commits.length,
          message: `Ingested ${added} commits (${skipped} already existed)`
        });
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 9. ADD ENTITY
  server.tool(
    'add_entity',
    'Create a named entity (person, tech, project, concept, file) in the project or global layer.',
    {
      name: z.string().describe('Entity name (e.g. "React", "auth-service")'),
      type: z.string().describe('Entity type: person, tech, project, concept, file'),
      scope: z.enum(['project', 'global']).optional().default('project').describe('Layer for the entity: "project" (default) or "global"')
    },
    async ({ name, type, scope = 'project' }) => {
      try {
        if (scope === 'global') {
          assertGlobalAllowed('add global entities');
          const globalStore = getGlobalStore({ createIfMissing: true });
          if (!globalStore) {
            return text({ error: 'Global layer is unavailable when an explicit DB override is active without SCOPEKEEP_GLOBAL_DB.' });
          }
          const id = globalStore.insertEntity(name, type);
          return text({ success: true, id, scope: 'global', name, type, message: `Entity "${name}" created (global)` });
        }
        const id = insertEntity(name, type);
        return text({ success: true, id, scope: 'project', name, type, message: `Entity "${name}" created` });
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 10. LINK ENTITY TO MEMORY
  server.tool(
    'link_entity_memory',
    'Connect an entity to a memory within the same layer (cross-layer links are disallowed).',
    {
      entity_name: z.string().describe('Name of the entity'),
      memory_id: z.number().optional().describe('ID of the memory to link (bare id defaults to project scope)'),
      memory_ref: z.string().optional().describe('Scoped memory reference ("project:<id>" or "global:<id>")'),
      scope: z.enum(['project', 'global']).optional().describe('Entity/memory layer (default: inferred from memory_ref or "project")'),
      relation: z.string().default('mentions').describe('Relationship type'),
      agent_id: z.string().optional().describe('Agent ID — restricts linking to this agent\'s namespace + shared')
    },
    async ({ entity_name, memory_id, memory_ref, scope, relation, agent_id }) => {
      try {
        const target = parseMemoryRef(memory_ref, memory_id, scope);
        if (scope && scope !== target.scope) {
          return text({ error: `Cross-layer entity links are not allowed (entity scope "${scope}" != memory scope "${target.scope}").` });
        }
        if (target.scope === 'global') {
          assertGlobalAllowed('link global entities');
          const globalStore = getGlobalStore({ createIfMissing: false });
          if (!globalStore) return text({ error: `Entity "${entity_name}" not found in global layer.` });
          const entity = globalStore.getEntityByName(entity_name);
          if (!entity) return text({ error: `Entity "${entity_name}" not found in global layer.` });
          const memory = globalStore.getMemory(target.id, getAccessNamespace(agent_id));
          if (!memory) return text({ error: `Memory ${target.ref} not found` });
          globalStore.insertEdge(entity.id, target.id, relation, 'entity', 'memory');
          return text({ success: true, scope: 'global', entity: entity_name, memory_id: target.id, memory_ref: target.ref, relation });
        }

        const namespace = getAccessNamespace(agent_id);
        const entity = getEntityByName(entity_name);
        if (!entity) return text({ error: `Entity "${entity_name}" not found.` });

        const memory = getMemory(target.id, namespace);
        if (!memory) return text({ error: `Memory ${target.ref} not found` });

        insertEdge(entity.id, target.id, relation, 'entity', 'memory');
        return text({ success: true, scope: 'project', entity: entity_name, memory_id: target.id, memory_ref: target.ref, relation });
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 11. SEARCH BY ENTITY
  server.tool(
    'search_by_entity',
    'Find all memories linked to a specific entity. In shared mode, scope="auto" searches both project and global layers with project winning on conflict; in sealed mode, reads stay strictly project-only.',
    {
      entity_name: z.string().describe('Name of the entity to search for'),
      agent_id: z.string().optional().describe('Agent ID used to enforce private-memory visibility'),
      scope: z.enum(['auto', 'project', 'global']).optional().default('auto').describe('Search scope: "auto" (default), "project", or "global"'),
      verbose: z.boolean().optional().default(false).describe('Include overridden global entries when project memories take precedence (default: false)')
    },
    async ({ entity_name, agent_id, scope = 'auto', verbose = false }) => {
      try {
        const { modeInfo, effectiveScope } = resolveReadScope(scope, 'search global entities');
        const accessNs = getAccessNamespace(agent_id);

        const entities = [];
        const projectMems = [];
        const globalMems = [];

        if (effectiveScope === 'project' || effectiveScope === 'auto') {
          const projEntity = getEntityByName(entity_name);
          if (projEntity) {
            entities.push({ ...projEntity, scope: 'project' });
            projectMems.push(...getMemoriesByEntity(projEntity.id, accessNs).map(m => decorateMemory(m, 'project')));
          }
        }

        if (effectiveScope === 'global' || effectiveScope === 'auto') {
          const globalStore = getGlobalStore({ createIfMissing: false });
          if (globalStore) {
            const globalEntity = globalStore.getEntityByName(entity_name);
            if (globalEntity) {
              entities.push(globalEntity);
              globalMems.push(...globalStore.getMemoriesByEntity(globalEntity.id, accessNs));
            }
          }
        }

        if (entities.length === 0) {
          return text({ error: `Entity "${entity_name}" not found` });
        }

        let activeGlobal = globalMems;
        let overriddenGlobal = [];
        if (effectiveScope === 'auto' && globalMems.length > 0) {
          const seenIds = new Set(projectMems.map(m => m.id));
          const allProjectMems = [...projectMems];
          for (const m of getRecentMemories(500, accessNs)) {
            if (!seenIds.has(m.id)) {
              seenIds.add(m.id);
              allProjectMems.push(decorateMemory(m, 'project'));
            }
          }
          ({ activeGlobal, overriddenGlobal } = applyProjectOverGlobalPrecedence(allProjectMems, globalMems));
        }

        const memories = annotateStalenessList([...projectMems, ...activeGlobal], WORKSPACE_ROOT);

        return text({
          entity: entities[0],
          ...(entities.length > 1 ? { entities } : {}),
          memories,
          count: memories.length,
          mode: modeInfo.mode,
          ...(verbose && overriddenGlobal.length > 0 ? { overridden_global: overriddenGlobal } : {})
        });
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // ============================================================
  // PRODUCTION-GRADE / NEW TOOLS
  // ============================================================

  // 12. GET MEMORY HISTORY
  server.tool(
    'get_memory_history',
    'Retrieve all versions of a memory, including archived versions and contradictions. Accepts a query string, numeric ID, or scoped ref ("project:<id>" / "global:<id>").',
    {
      query: z.string().optional().describe('The content, search query, numeric ID, or scoped ref ("project:<id>" / "global:<id>")'),
      ref: z.string().optional().describe('Scoped memory reference ("project:<id>" or "global:<id>")'),
      scope: z.enum(['auto', 'project', 'global']).optional().default('auto').describe('Search scope: "auto" (default), "project", or "global"')
    },
    async ({ query, ref, scope = 'auto' }) => {
      try {
        const effectiveQuery = ref || query;
        if (!effectiveQuery || !String(effectiveQuery).trim()) {
          return text({ error: 'Provide query or ref to inspect memory history.' });
        }
        const trimmed = String(effectiveQuery).trim();
        const refMatch = trimmed.match(/^(project|global):(\d+)$/i);
        const requestedScope = refMatch ? refMatch[1].toLowerCase() : scope;
        const { modeInfo, effectiveScope } = resolveReadScope(requestedScope, 'read global memory history');

        const histories = {};

        const decorateChain = (chain, layerScope) => {
          const decorated = annotateStalenessList(chain.map(item => decorateMemory(item, layerScope)), WORKSPACE_ROOT);
          for (let idx = 0; idx < decorated.length; idx++) {
            decorated[idx].diff_from_previous = idx > 0
              ? diffWords(decorated[idx - 1].content, decorated[idx].content)
              : null;
          }
          return decorated;
        };

        if (refMatch) {
          const targetScope = refMatch[1].toLowerCase();
          const targetId = Number(refMatch[2]);
          if (targetScope === 'global') {
            const gs = getGlobalStore({ createIfMissing: false });
            const mem = gs ? gs.getAnyMemoryById(targetId) : null;
            if (!mem) return text({ message: `No global memory found for ${trimmed}.` });
            histories[trimmed] = decorateChain(gs.getMemoryHistoryChain(targetId), 'global');
            return text({ query: trimmed, mode: modeInfo.mode, histories });
          } else {
            const mem = getAnyMemoryById(targetId);
            if (!mem) return text({ message: `No project memory found for ${trimmed}.` });
            histories[targetId] = decorateChain(getMemoryHistoryChain(targetId), 'project');
            return text({ query: trimmed, mode: modeInfo.mode, histories });
          }
        }

        if (effectiveScope === 'project' || effectiveScope === 'auto') {
          let hits = [];
          const queryAsId = Number(trimmed);
          if (!isNaN(queryAsId) && Number.isInteger(queryAsId)) {
            const mem = getAnyMemoryById(queryAsId);
            if (mem) hits.push({ id: mem.id });
          }
          if (hits.length === 0) hits = searchAllMemoriesFts(trimmed, 5);
          if (hits.length === 0) {
            try {
              hits = db.prepare("SELECT id FROM memories WHERE workspace_id = ? AND content LIKE ? ESCAPE '\\' LIMIT 5")
                .all(WORKSPACE_ID, `%${escapeLikePattern(trimmed)}%`);
            } catch (_) {}
          }

          const seenProjectChains = new Set();
          for (const hit of hits) {
            const chain = getMemoryHistoryChain(hit.id);
            if (chain.length === 0) continue;
            const chainKey = chain.map(c => c.id).sort((a, b) => a - b).join(',');
            if (seenProjectChains.has(chainKey)) continue;
            seenProjectChains.add(chainKey);
            histories[hit.id] = decorateChain(chain, 'project');
          }
        }

        if (effectiveScope === 'global' || effectiveScope === 'auto') {
          const gs = getGlobalStore({ createIfMissing: false });
          if (gs) {
            let gHits = [];
            const queryAsId = Number(trimmed);
            if (effectiveScope === 'global' && !isNaN(queryAsId) && Number.isInteger(queryAsId)) {
              const mem = gs.getAnyMemoryById(queryAsId);
              if (mem) gHits.push({ id: mem.id });
            }
            if (gHits.length === 0) gHits = gs.searchAllMemoriesFts(trimmed, 5);
            if (gHits.length === 0) {
              try {
                gHits = gs.db.prepare("SELECT id FROM memories WHERE workspace_id = ? AND content LIKE ? ESCAPE '\\' LIMIT 5")
                  .all('global', `%${escapeLikePattern(trimmed)}%`);
              } catch (_) {}
            }
            const seenGlobalChains = new Set();
            for (const hit of gHits) {
              const chain = gs.getMemoryHistoryChain(hit.id);
              if (chain.length === 0) continue;
              const chainKey = chain.map(c => c.id).sort((a, b) => a - b).join(',');
              if (seenGlobalChains.has(chainKey)) continue;
              seenGlobalChains.add(chainKey);
              histories[formatMemoryRef('global', hit.id)] = decorateChain(chain, 'global');
            }
          }
        }

        if (Object.keys(histories).length === 0) {
          return text({ message: 'No memories matching query found.', mode: modeInfo.mode });
        }

        return text({ query: trimmed, mode: modeInfo.mode, histories });
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 13. GET AGENT STATS
  server.tool(
    'get_agent_stats',
    'Retrieve reputation statistics and activity logs for all active agents (includes separate global layer counts in shared mode).',
    {},
    async () => {
      try {
        const modeInfo = resolveWorkspaceMode();
        const stats = getAllAgentStats();
        const payload = { stats, count: stats.length, mode: modeInfo.mode };
        if (!modeInfo.sealed) {
          const gs = getGlobalStore({ createIfMissing: false });
          const globalStats = gs ? gs.getAllAgentStats() : [];
          const globalSummary = getGlobalStatusSummary();
          payload.global_stats = globalStats;
          payload.global_count = globalStats.length;
          payload.global_memories = {
            active: globalSummary.active,
            archived: globalSummary.archived,
            total: globalSummary.total
          };
        }
        return text(payload);
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 14. EXPORT AUDIT LOG
  server.tool(
    'export_audit_log',
    'Exports query attestation log records within a timestamp range for compliance audits.',
    {
      start_date: z.string().describe('Start date ISO8601 (e.g. 2026-06-01T00:00:00Z)'),
      end_date: z.string().describe('End date ISO8601')
    },
    async ({ start_date, end_date }) => {
      try {
        const modeInfo = resolveWorkspaceMode();
        const logs = getAttestationsByDateRange(start_date, end_date).map(log => ({
          ...log,
          mode: log.workspace_mode || 'shared'
        }));
        return text({ logs, count: logs.length, mode: modeInfo.mode });
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 15. VERIFY ATTESTATION
  server.tool(
    'verify_attestation',
    'Verify the Ed25519 signature and hash-chain integrity of a specific attestation.',
    {
      attestation_id: z.string().describe('The UUID of the attestation to verify')
    },
    async ({ attestation_id }) => {
      try {
        const report = verifyChainIntegrity(attestation_id);
        return text(report);
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 16. GET FILE HISTORY
  server.tool(
    'get_file_history',
    'Fetch all commit memories and architectural choices that modified a specific file.',
    {
      file_path: z.string().describe('Relative or absolute file path'),
      agent_id: z.string().optional().describe('Agent ID used to enforce private-memory visibility')
    },
    async ({ file_path, agent_id }) => {
      try {
        const entity = getEntityByName(file_path);
        if (!entity) return text({ message: `No git history entity found for file: ${file_path}`, memories: [] });

        const memories = annotateStalenessList(
          getMemoriesByEntity(entity.id, getAccessNamespace(agent_id)).map(m => decorateMemory(m, 'project')),
          WORKSPACE_ROOT
        );
        return text({ file_path, memories, count: memories.length });
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 17. WATCH GIT REPO
  server.tool(
    'watch_git_repo',
    'Subscribe to and poll a repository for changes, auto-ingesting new commits every 5 minutes.',
    {
      repo_path: z.string().describe('Absolute path to the repository')
    },
    async ({ repo_path }) => {
      try {
        const scopedRepoPath = assertWorkspacePath(repo_path);
        if (watchers.has(scopedRepoPath)) {
          return text({ success: true, message: `Repository ${scopedRepoPath} is already being watched.` });
        }

        const intervalId = setInterval(async () => {
          console.error(`[scopekeep-watcher] Running scheduled ingestion for: ${scopedRepoPath}`);
          try {
            const result = await getRecentCommits(scopedRepoPath, 10);
            let added = 0;
            for (const commit of result) {
              const hashPrefix = commit.hash.slice(0, 7);
              // Bug 1 fix: use LIKE-based query for hash prefix matching
              if (memoryExistsByHashPrefix(`[${hashPrefix}]%`)) continue;

              const id = insertMemory(commit.fullText, commit.importance, {
                source_type: 'git',
                source_id: commit.hash,
                confidence: 0.8
              });
              const embedding = await generateEmbedding(commit.fullText);
              insertVector(id, embedding);

              const authorId = insertEntity(commit.author, 'person');
              if (authorId) insertEdge(authorId, id, 'authored', 'entity', 'memory');

              for (const file of commit.files) {
                const fileId = insertEntity(file, 'file');
                if (fileId) insertEdge(fileId, id, 'touches', 'entity', 'memory');
              }
              added++;
            }
            if (added > 0) {
              searchCache.invalidate();
              console.error(`[scopekeep-watcher] Ingested ${added} new commits from ${scopedRepoPath}`);
            }
          } catch (e) {
            console.error(`[scopekeep-watcher] Ingestion failed for ${scopedRepoPath}: ${e.message}`);
          }
        }, 300000); // 5 minutes

        watchers.set(scopedRepoPath, intervalId);
        return text({ success: true, message: `Started watching repository at ${scopedRepoPath}` });
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 18. GET OPTIMIZED CONTEXT
  server.tool(
    'get_optimized_context',
    'Compile a condensed context prompt within a token budget by hopping the knowledge graph and ranking by temporal decay + agent reputation. In shared mode, scope="auto" merges project + global (project wins on conflict) and labels each item\'s scope.',
    {
      query: z.string().describe('The search query context'),
      max_tokens: z.number().default(2000).describe('Token budget for LLM context compression (default: 2000)'),
      agent_id: z.string().optional().describe('Agent ID requesting context — filters to this agent\'s namespace + shared'),
      session_id: z.string().optional().describe('Session ID'),
      scope: z.enum(['auto', 'project', 'global']).optional().default('auto').describe('Retrieval scope: "auto" (default), "project", or "global"'),
      intent: z.string().optional().describe('The active task intent / category (e.g. debugging, ui_styling, database_management)'),
      verbose: z.boolean().optional().default(false).describe('Include duplicate full memory objects, overridden global items, and full attestation blob (default: false for compact token savings)')
    },
    async ({ query, max_tokens, agent_id, session_id, scope = 'auto', intent, verbose = false }) => {
      try {
        const namespace = getAccessNamespace(agent_id);
        const contextData = await getOptimizedContext(query, max_tokens, agent_id, session_id, namespace, intent, scope);

        const retrievedCount = contextData?.memories?.length ?? 0;
        if (retrievedCount > 0) {
          memoryEventBus.emit('memory_retrieved', {
            tool: 'get_optimized_context',
            query,
            count: retrievedCount,
            agent_id: agent_id || 'unknown',
            namespace: namespace || 'shared',
            token_budget: max_tokens,
            memory_ids: contextData.memories.map(m => m.id),
            memory_refs: contextData.memories.map(m => m.ref)
          });
        }

        const workspaceMode = contextData.mode || resolveWorkspaceMode().mode;

        const payload = verbose ? contextData : {
          context: contextData.context,
          memories: (contextData.memories || []).map(m => {
            const itemScope = m.scope || 'project';
            const entry = {
              id: m.id,
              scope: itemScope,
              ref: m.ref || formatMemoryRef(itemScope, m.id),
              source: m.source,
              score: Number(Number(m.score || 0).toFixed(3)),
              compressed: Boolean(m.compressed)
            };
            if (m.stale) entry.stale = true;
            if (m.stale_reason) entry.stale_reason = m.stale_reason;
            if (m.stale_paths) entry.stale_paths = m.stale_paths;
            if (m.skipped_paths) entry.skipped_paths = m.skipped_paths;
            return entry;
          }),
          mode: workspaceMode,
          intent: contextData.intent,
          urgency: contextData.urgency,
          suggested_actions: contextData.suggested_actions,
          attestation: contextData.attestation
            ? {
                attestation_id: contextData.attestation.attestation_id,
                mode: contextData.attestation.workspace_mode || workspaceMode,
                signature: contextData.attestation.signature
              }
            : null
        };

        const { corpusStats, archivedRow } = getCachedCorpusStats();
        const archivedCount = Number(archivedRow?.c || 0);
        const totalCorpusTokens = corpusStats.raw_tokens_exact + Math.ceil(Number(archivedRow?.ch || 0) / 4);
        const deliveredTokens = estimateTokens(JSON.stringify(payload));
        const legacyTokens = estimateTokens(JSON.stringify(contextData, null, 2));
        const wireSaved = Math.max(0, legacyTokens - deliveredTokens);
        const metric = recordTokenMetric({
          tool: 'get_optimized_context',
          agentId: agent_id,
          baselineTokens: totalCorpusTokens,
          deliveredTokens,
          wireSavedTokens: wireSaved,
          memoriesTotal: corpusStats.memory_count + archivedCount,
          memoriesDelivered: retrievedCount,
          staleFiltered: archivedCount
        });
        if (!verbose) {
          payload.token_savings = {
            delivered: metric.delivered_tokens,
            saved: metric.saved_tokens,
            wire_saved: wireSaved
          };
        }

        return text(payload);
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 19. CONSOLIDATE MEMORIES
  server.tool(
    'consolidate_memories',
    'Review highly similar memories per layer and return non-destructive merge proposals. Durable facts are never changed automatically and global/project layers are never merged together.',
    {
      scope: z.enum(['auto', 'project', 'global']).optional().default('auto').describe('Consolidation scope: "auto" (runs each layer separately in shared mode), "project", or "global"')
    },
    async ({ scope = 'auto' } = {}) => {
      try {
        const report = await consolidateMemories(getAccessNamespace(null), scope);
        return text(report);
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 20. GET TOKEN SAVINGS & WORKSPACE ROI
  server.tool(
    'get_token_savings',
    'Return an auditable token-savings and ROI telemetry report for the current workspace (plus separate global layer counts in shared mode).',
    {},
    async () => {
      try {
        const modeInfo = resolveWorkspaceMode();
        const savings = computeWorkspaceSavings({ workspaceRoot: WORKSPACE_ROOT });
        const payload = { ...savings, mode: modeInfo.mode };
        if (!modeInfo.sealed) {
          const globalSummary = getGlobalStatusSummary();
          const gs = globalSummary.exists ? getGlobalStore({ createIfMissing: false }) : null;
          payload.global = {
            active: globalSummary.active,
            archived: globalSummary.archived,
            total: globalSummary.total,
            raw_tokens_exact: gs ? gs.getContentStats().raw_tokens_exact : 0
          };
        }
        return text(payload);
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // 21. OPTIMIZE TOKEN BUDGET
  server.tool(
    'optimize_token_budget',
    'Actively optimize workspace memories and rule files for lower token consumption: compresses verbose summaries via on-device summarizer and compacts AGENTS.md / .cursorrules Active Context.',
    {},
    async () => {
      try {
        const res = await runTokenOptimization({ workspaceRoot: WORKSPACE_ROOT });
        return text(res);
      } catch (err) {
        return text({ error: err.message });
      }
    }
  );

  // Restore original method
  server.tool = originalTool;

  // In compact mode, register the single Zod-validated escape-hatch router so all
  // advanced/graph/audit/time-travel/ops tools remain 100% reachable on demand.
  if (mode === 'compact' && advancedOrder.length > 0) {
    const actionValues = ['help', ...advancedOrder];
    const routerDescription =
      `Run any advanced ScopeKeep tool on demand (keeps prompt overhead low without losing features). ` +
      `Actions: ${advancedOrder.join(', ')}. Use action="help" (optionally args:{action:"<name>"}) to inspect exact parameter names.`;

    const routerHandler = async ({ action, args = {} }) => {
      if (action === 'help') {
        const target = typeof args?.action === 'string' ? args.action.trim() : '';
        if (target && toolMetadata.has(target)) {
          const meta = toolMetadata.get(target);
          return text({
            action: target,
            description: meta.description,
            params: meta.paramKeys
          });
        }
        const catalog = {};
        for (const act of advancedOrder) {
          const meta = toolMetadata.get(act);
          catalog[act] = {
            params: meta?.paramKeys || [],
            description: (meta?.description || '').split('.')[0]
          };
        }
        return text({ actions: catalog, count: advancedOrder.length });
      }

      const handler = toolHandlers.get(action);
      const meta = toolMetadata.get(action);
      if (!handler || !meta) {
        return text({ error: `Unknown advanced action "${action}". Valid actions: ${advancedOrder.join(', ')}` });
      }
      const parsed = meta.schema.safeParse(args && typeof args === 'object' ? args : {});
      if (!parsed.success) {
        const issues = parsed.error.issues.map(i => `${i.path.join('.') || 'args'}: ${i.message}`).join('; ');
        return text({
          error: `Invalid args for ${action}: ${issues}`,
          expected_params: meta.paramKeys
        });
      }
      return await handler(parsed.data);
    };

    const routerSchemaShape = {
      action: z.enum(actionValues).describe('Advanced tool name to invoke, or "help" to list exact parameters'),
      args: z.record(z.string(), z.unknown()).optional().default({}).describe('Arguments object matching the chosen action')
    };
    toolHandlers.set('scopekeep_advanced', routerHandler);
    toolMetadata.set('scopekeep_advanced', {
      description: routerDescription,
      schema: z.object(routerSchemaShape),
      paramKeys: ['action', 'args']
    });
    originalTool(
      'scopekeep_advanced',
      routerDescription,
      routerSchemaShape,
      { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      routerHandler
    );
    count++;
  }

  return count;
}

// ============================================================
// HELPERS
// ============================================================

/** Format a response as compact MCP text content (avoids ~25-30% pretty-print JSON whitespace tokens) */
function text(data) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data) }]
  };
}

/**
 * Compute word-level diff between two text strings using dynamic programming.
 * Highlights additions as [+added+] and deletions as [-deleted-].
 * @param {string} oldStr - Original text
 * @param {string} newStr - New version of text
 * @returns {string} Diff string
 */
function diffWords(oldStr, newStr) {
  const oldWords = oldStr.split(/(\s+)/);
  const newWords = newStr.split(/(\s+)/);
  
  const dp = Array(oldWords.length + 1).fill(0).map(() => Array(newWords.length + 1).fill(0));
  
  for (let i = 1; i <= oldWords.length; i++) {
    for (let j = 1; j <= newWords.length; j++) {
      if (oldWords[i-1] === newWords[j-1]) {
        dp[i][j] = dp[i-1][j-1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i-1][j], dp[i][j-1]);
      }
    }
  }
  
  let i = oldWords.length;
  let j = newWords.length;
  const result = [];
  
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && oldWords[i-1] === newWords[j-1]) {
      result.unshift({ type: 'common', value: oldWords[i-1] });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j-1] >= dp[i-1][j])) {
      result.unshift({ type: 'added', value: newWords[j-1] });
      j--;
    } else {
      result.unshift({ type: 'removed', value: oldWords[i-1] });
      i--;
    }
  }

  // Combine consecutive items of the same type
  const combined = [];
  for (const part of result) {
    if (combined.length > 0 && combined[combined.length - 1].type === part.type) {
      combined[combined.length - 1].value += part.value;
    } else {
      combined.push({ ...part });
    }
  }

  return combined.map(part => {
    if (part.type === 'added') return `[+${part.value}+]`;
    if (part.type === 'removed') return `[-${part.value}-]`;
    return part.value;
  }).join('');
}

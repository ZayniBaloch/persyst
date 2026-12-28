/**
 * tool-profile.js — MCP Tool Profile Resolution & Validation (zero-DB)
 *
 * Kept separate from src/tools.js so CLI validation in index.js can reject
 * invalid `--profile` / `SCOPEKEEP_TOOL_PROFILE` values and exit 2 before
 * initializing SQLite or starting the stdio transport.
 */

import { getEnv } from './env.js';

export const VALID_TOOL_PROFILES = Object.freeze(['core', 'full', 'compact']);

export const CORE_PROFILE_TOOLS = new Set([
  'add_memory',
  'save_conversation_insights',
  'search_memories',
  'get_memory',
  'update_memory',
  'delete_memory',
  'get_memory_history',
  'get_optimized_context'
]);

/**
 * Concise tool & parameter descriptions applied ONLY in the lean `core` profile.
 * Parameter names, types, defaults, enums, and annotations remain identical to `full`.
 */
const CORE_LEAN_DESCRIPTIONS = Object.freeze({
  add_memory: {
    description: 'Store a durable memory (scope="project" default, or "global" for user preferences).',
    params: {
      content: 'Memory text',
      importance: 'Importance 0–1 (default 1.0)',
      agent_id: 'Agent ID',
      session_id: 'Session ID',
      shared: 'Visible to all agents (default true)',
      scope: 'Layer: project (default) or global',
      auto_supersede: 'Auto-supersede contradicted same-layer memories'
    }
  },
  save_conversation_insights: {
    description: 'Batch-save prefixed insights (Decision:/Rule:/Config:/Preference:/Stack:); auto-routes Preference: to global in shared mode.',
    params: {
      insights: 'Prefixed insight sentences',
      conversation_text: 'Optional raw transcript to extract from',
      agent_id: 'Agent ID',
      session_id: 'Session ID',
      scope: 'Optional layer override (project|global)',
      auto_supersede: 'Auto-supersede older same-layer facts'
    }
  },
  search_memories: {
    description: 'Hybrid recall of current memories (project wins over global in scope="auto").',
    params: {
      query: 'Search query',
      limit: 'Max results (default 5)',
      agent_id: 'Agent ID filter',
      session_id: 'Session ID',
      scope: 'Scope: auto|project|global',
      mode: 'Mode: hybrid|rrf|bm25|vector',
      verbose: 'Include full metadata and overridden_global'
    }
  },
  get_memory: {
    description: 'Fetch one memory by ref ("project:<id>"|"global:<id>") or numeric ID.',
    params: {
      id: 'Numeric ID (project default)',
      ref: 'Scoped ref ("project:<id>"|"global:<id>")',
      scope: 'Layer for numeric id',
      agent_id: 'Agent ID filter'
    }
  },
  update_memory: {
    description: 'Supersede a memory by ref or ID, archiving the prior version in the same layer.',
    params: {
      id: 'Numeric ID',
      ref: 'Scoped ref',
      scope: 'Layer for numeric id',
      content: 'New content',
      agent_id: 'Agent ID'
    }
  },
  delete_memory: {
    description: 'Permanently delete a memory by ref or numeric ID.',
    params: {
      id: 'Numeric ID',
      ref: 'Scoped ref',
      scope: 'Layer for numeric id',
      agent_id: 'Agent ID filter'
    }
  },
  get_memory_history: {
    description: 'Retrieve archived versions and contradictions for a memory by query, ID, or ref.',
    params: {
      query: 'Query, ID, or ref',
      ref: 'Scoped ref',
      scope: 'Scope: auto|project|global'
    }
  },
  get_optimized_context: {
    description: 'Build a token-budgeted context brief across project and global layers.',
    params: {
      query: 'Context query',
      max_tokens: 'Token budget (default 2000)',
      agent_id: 'Agent ID filter',
      session_id: 'Session ID',
      scope: 'Scope: auto|project|global',
      intent: 'Optional task intent',
      verbose: 'Include full objects and overridden_global'
    }
  }
});

/**
 * Return concise description + cloned Zod schema shape for `core` profile registration.
 */
export function applyCoreLeanMetadata(name, description, schemaShape) {
  const lean = CORE_LEAN_DESCRIPTIONS[name];
  if (!lean) return { description, schemaShape };
  const compactShape = {};
  for (const [key, field] of Object.entries(schemaShape || {})) {
    const shortDesc = lean.params?.[key];
    compactShape[key] = (shortDesc && field && typeof field.describe === 'function')
      ? field.describe(shortDesc)
      : field;
  }
  return {
    description: lean.description,
    schemaShape: compactShape
  };
}

export const COMPACT_CORE_TOOLS = new Set([
  'search_memories',
  'add_memory',
  'save_conversation_insights',
  'get_file_history',
  'delete_memory'
]);

/**
 * Parse `--profile <value>` or `--profile=<value>` from an argv array.
 * Returns `{ present: boolean, value: string | undefined }`.
 */
export function parseProfileArg(argv = process.argv) {
  const args = Array.isArray(argv) ? argv.slice(2) : [];
  let result = { present: false, value: undefined };
  for (let i = 0; i < args.length; i++) {
    const arg = String(args[i]);
    if (arg === '--profile') {
      const next = args[i + 1];
      if (next === undefined || String(next).startsWith('-')) {
        result = { present: true, value: '' };
      } else {
        result = { present: true, value: String(next) };
        i++;
      }
    } else if (arg.startsWith('--profile=')) {
      result = { present: true, value: arg.slice('--profile='.length) };
    }
  }
  return result;
}

function validateToolProfile(raw, sourceLabel) {
  const normalized = String(raw ?? '').trim().toLowerCase();
  if (!VALID_TOOL_PROFILES.includes(normalized)) {
    const display = raw === '' ? '(missing value)' : String(raw);
    const err = new Error(
      `Invalid ScopeKeep tool profile "${display}" (${sourceLabel}). Allowed values: ${VALID_TOOL_PROFILES.join(', ')}.`
    );
    err.code = 'INVALID_TOOL_PROFILE';
    throw err;
  }
  return normalized;
}

/**
 * Resolve the active MCP tool profile.
 * Precedence (highest first):
 *   1. `--profile <value>` / `--profile=<value>` CLI flag
 *   2. `SCOPEKEEP_TOOL_PROFILE` (or legacy `PERSYST_TOOL_PROFILE`)
 *   3. explicit programmatic `overrideMode` (`options.mode`)
 *   4. legacy `SCOPEKEEP_TOOLSET` -> `PERSYST_TOOLSET` -> `--compact`
 *   5. default `'core'`
 */
export function resolveToolsetMode(overrideMode = null, { argv = process.argv, env = process.env } = {}) {
  const cliProfile = parseProfileArg(argv);
  if (cliProfile.present) {
    return validateToolProfile(cliProfile.value, '--profile');
  }

  const envProfile = getEnv('SCOPEKEEP_TOOL_PROFILE', undefined, env);
  if (envProfile !== undefined) {
    return validateToolProfile(envProfile, 'SCOPEKEEP_TOOL_PROFILE');
  }

  if (overrideMode !== null && overrideMode !== undefined && String(overrideMode).trim() !== '') {
    return validateToolProfile(overrideMode, 'options.mode');
  }

  const legacyToolset = getEnv('SCOPEKEEP_TOOLSET', undefined, env);
  if (legacyToolset !== undefined) {
    return validateToolProfile(legacyToolset, 'SCOPEKEEP_TOOLSET');
  }

  if (Array.isArray(argv) && argv.slice(2).includes('--compact')) {
    return 'compact';
  }

  return 'core';
}

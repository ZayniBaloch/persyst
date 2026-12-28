/**
 * env.js — Canonical ScopeKeep Environment Variable Resolution & Legacy Alias Map
 *
 * ScopeKeep is the public brand. Every legacy `PERSYST_*` environment variable
 * has a canonical `SCOPEKEEP_*` equivalent. Canonical `SCOPEKEEP_*` variables
 * always take precedence; `PERSYST_*` variables remain supported as deprecated
 * aliases so existing configurations keep working without breakage.
 */

export const ENV_ALIASES = Object.freeze({
  SCOPEKEEP_DIR: ['PERSYST_DIR'],
  SCOPEKEEP_WORKSPACE_ROOT: ['PERSYST_WORKSPACE_ROOT', 'PERSYST_PROJECT_ROOT'],
  SCOPEKEEP_WORKSPACE_ID: ['PERSYST_WORKSPACE_ID'],
  SCOPEKEEP_DB: ['PERSYST_DB'],
  SCOPEKEEP_SEALED: ['PERSYST_SEALED'],
  SCOPEKEEP_PROJECT: ['PERSYST_PROJECT'],
  SCOPEKEEP_TOOL_PROFILE: ['PERSYST_TOOL_PROFILE'],
  SCOPEKEEP_TOOLSET: ['PERSYST_TOOLSET'],
  SCOPEKEEP_SEARCH_MODE: ['PERSYST_SEARCH_MODE'],
  SCOPEKEEP_AUTO_SUPERSEDE: ['PERSYST_AUTO_SUPERSEDE'],
  SCOPEKEEP_HTTP_ENABLED: ['PERSYST_HTTP_ENABLED'],
  SCOPEKEEP_HOST: ['PERSYST_HOST'],
  SCOPEKEEP_HTTP_AUTH: ['PERSYST_HTTP_AUTH'],
  SCOPEKEEP_API_KEY: ['PERSYST_API_KEY'],
  SCOPEKEEP_TOKEN_FILE: ['PERSYST_TOKEN_FILE'],
  SCOPEKEEP_ALLOWED_ORIGINS: ['PERSYST_ALLOWED_ORIGINS'],
  SCOPEKEEP_ENABLE_GENERIC_TOOL: ['PERSYST_ENABLE_GENERIC_TOOL'],
  SCOPEKEEP_MAX_BODY_BYTES: ['PERSYST_MAX_BODY_BYTES'],
  SCOPEKEEP_CAPTURE_ENABLED: ['PERSYST_CAPTURE_ENABLED'],
  SCOPEKEEP_AUTO_CONSOLIDATE: ['PERSYST_AUTO_CONSOLIDATE'],
  SCOPEKEEP_ATTEST_QUERY_TEXT: ['PERSYST_ATTEST_QUERY_TEXT'],
  SCOPEKEEP_REINDEX_ON_START: ['PERSYST_REINDEX_ON_START'],
  SCOPEKEEP_UPDATE_RULES: ['PERSYST_UPDATE_RULES'],
  SCOPEKEEP_DEBUG: ['PERSYST_DEBUG'],
  SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: ['PERSYST_LIGHTWEIGHT_EMBEDDINGS'],
  SCOPEKEEP_ALLOW_CLOUD_EGRESS: ['PERSYST_ALLOW_CLOUD_EGRESS'],
  SCOPEKEEP_CONFIG_FILE: ['PERSYST_CONFIG_FILE'],
  SCOPEKEEP_RUN_BY_NODE: ['PERSYST_RUN_BY_NODE']
});

/**
 * Resolve a canonical `SCOPEKEEP_*` environment variable, falling back to its
 * deprecated `PERSYST_*` alias(es) and finally `defaultValue`.
 */
export function getEnv(canonicalName, defaultValue = undefined, env = process.env) {
  const primary = env[canonicalName];
  if (primary !== undefined && primary !== '') {
    return primary;
  }
  const aliases = ENV_ALIASES[canonicalName] || [];
  for (const alias of aliases) {
    const legacy = env[alias];
    if (legacy !== undefined && legacy !== '') {
      return legacy;
    }
  }
  return defaultValue;
}

/**
 * Convenience helper returning true when the canonical env var (or its legacy alias) is `'1'`.
 */
export function isEnvEnabled(canonicalName, env = process.env) {
  return getEnv(canonicalName, undefined, env) === '1';
}

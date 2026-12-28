import { existsSync, readFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

/**
 * Return the primary ScopeKeep user data directory (~/.scopekeep by default).
 */
export function getScopeKeepDir() {
  return process.env.SCOPEKEEP_DIR || process.env.PERSYST_DIR || join(homedir(), '.scopekeep');
}

/**
 * Return the legacy ~/.persyst directory path for backwards-compatible fallbacks.
 */
export function getLegacyPersystDir() {
  return join(homedir(), '.persyst');
}

/**
 * Resolve the Ed25519 attestation key directory, preserving existing legacy keys if present.
 */
export function getKeysDir() {
  const modern = join(getScopeKeepDir(), 'keys');
  const legacy = join(getLegacyPersystDir(), 'keys');
  if (
    !existsSync(join(modern, 'private.pem')) &&
    existsSync(join(legacy, 'private.pem'))
  ) {
    return legacy;
  }
  return modern;
}

/**
 * Resolve the gateway token file path for writing or reading.
 */
export function getGatewayTokenPath() {
  const configured = process.env.SCOPEKEEP_TOKEN_FILE || process.env.PERSYST_TOKEN_FILE;
  if (configured) return configured;
  const modern = join(getScopeKeepDir(), 'gateway-token');
  const legacy = join(getLegacyPersystDir(), 'gateway-token');
  if (!existsSync(modern) && existsSync(legacy)) {
    return legacy;
  }
  return modern;
}

/**
 * Read the configured HTTP gateway bearer token from env or disk.
 */
export function readGatewayToken() {
  const envToken = process.env.SCOPEKEEP_API_KEY || process.env.PERSYST_API_KEY;
  if (envToken) return envToken;
  const candidates = [
    process.env.SCOPEKEEP_TOKEN_FILE,
    process.env.PERSYST_TOKEN_FILE,
    join(getScopeKeepDir(), 'gateway-token'),
    join(getLegacyPersystDir(), 'gateway-token')
  ].filter(Boolean);

  for (const tokenPath of candidates) {
    try {
      if (existsSync(tokenPath)) {
        const value = readFileSync(tokenPath, 'utf8').trim();
        if (value) return value;
      }
    } catch (_) {
      // Ignore unreadable token candidates and check next fallback.
    }
  }
  return null;
}

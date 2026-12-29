/**
 * anchors.js — Code-Anchored Staleness Detection for Technical Memories
 *
 * Ties technical memories to repo-relative source files via CRLF-normalized
 * SHA-256 content hashes and optional git HEAD SHA. On recall, detects
 * modified or deleted files locally (<20 ms with per-request hash caching)
 * and emits non-destructive staleness warnings.
 *
 * Security guardrails:
 *   - Rejects path traversal (`..`), absolute paths, drive/UNC paths, and
 *     symlinks resolving outside the workspace root.
 *   - Never reads secret/credential files (`.env*`, `*.pem`, `*.key`, `id_rsa*`,
 *     `.npmrc`, credential/secret configs, or anything under `.git/`).
 *   - Skips files larger than 1 MB without hashing.
 *   - Never includes file contents in responses or logs.
 */

import crypto from 'crypto';
import { execFileSync } from 'child_process';
import { closeSync, constants, existsSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from 'fs';
import { basename, extname, isAbsolute, relative, resolve, sep } from 'path';

export const MAX_EXPLICIT_ANCHORS = 10;
export const MAX_AUTO_ANCHORS = 5;
export const MAX_ANCHOR_FILE_BYTES = 1024 * 1024; // 1 MB

const TECHNICAL_PREFIX_RE = /^(?:Decision|Rule|Config|Stack|Architecture|Invariant|Constraint|API|Schema)\s*:/i;

const SECRET_EXTENSIONS = new Set([
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.jks',
  '.keystore',
  '.secret',
  '.secrets',
  '.env'
]);

const SECRET_BASENAMES = new Set([
  '.env',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.htpasswd',
  '.pgpass',
  'secret',
  'secrets',
  'credential',
  'credentials',
  'credentials.json',
  'secrets.json',
  'secrets.yaml',
  'secrets.yml',
  'secret.json',
  'secret.yaml',
  'secret.yml',
  'service-account.json',
  'service_account.json',
  'scopekeep.key'
]);

const FORBIDDEN_DIR_SEGMENTS = new Set(['.git', '.ssh', '.aws', '.gnupg']);

/**
 * Returns true if a normalized POSIX relative path points to a secret,
 * credential, private-key, or `.git` internal file that must never be read.
 */
export function isSecretOrSensitivePath(posixPath) {
  const normalized = String(posixPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized) return true;
  const parts = normalized.split('/').filter(Boolean);
  for (const part of parts) {
    if (FORBIDDEN_DIR_SEGMENTS.has(part.toLowerCase())) {
      return true;
    }
  }
  const base = basename(normalized).toLowerCase();
  if (SECRET_BASENAMES.has(base)) return true;
  if (base === '.env' || base.startsWith('.env.') || base.endsWith('.env')) return true;
  if (/^id_(?:rsa|ed25519|ecdsa|dsa)(?:\..+)?$/i.test(base)) return true;
  if (/^(?:secrets?|credentials?)\.[^.]+$/i.test(base)) return true;
  if (/^.*[-_.](?:secrets?|credentials?)\.(?:json|ya?ml|toml|ini|txt|cfg|conf|env)$/i.test(base)) return true;

  const ext = extname(base);
  if (SECRET_EXTENSIONS.has(ext)) return true;
  return false;
}

/**
 * Normalize a path into forward-slash POSIX format without leading `./`.
 */
function toPosixRelative(p) {
  return String(p || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/\/+$/, '');
}

/**
 * Validate a candidate repo-relative path against traversal, absolute/UNC/drive
 * prefixes, secret-file patterns, and symlink escape out of `projectRoot`.
 *
 * Returns `{ valid: true, relPath, fullPath, realPath, exists, isTooLarge, size }`
 * or `{ valid: false, reason, path }`.
 */
export function validateAnchorPath(rawPath, projectRoot, { allowMissing = false } = {}) {
  const original = String(rawPath ?? '').trim();
  if (!original || !projectRoot) {
    return { valid: false, reason: 'empty_path', path: original };
  }
  if (original.includes('\0')) {
    return { valid: false, reason: 'invalid_path', path: original };
  }

  // Reject absolute paths (POSIX `/`, Windows drive `C:`, UNC `\\` or `//`)
  if (
    original.startsWith('/') ||
    original.startsWith('\\') ||
    original.startsWith('//') ||
    /^[a-zA-Z]:/.test(original) ||
    isAbsolute(original)
  ) {
    return { valid: false, reason: 'absolute_path_rejected', path: original };
  }

  const normalized = toPosixRelative(original);
  if (!normalized) {
    return { valid: false, reason: 'empty_path', path: original };
  }

  const segments = normalized.split('/');
  if (segments.some(s => s === '..' || s === '')) {
    return { valid: false, reason: 'path_traversal_rejected', path: original };
  }

  if (isSecretOrSensitivePath(normalized)) {
    return { valid: false, reason: 'secret_file_rejected', path: normalized };
  }

  let rootReal;
  try {
    rootReal = realpathSync(projectRoot);
  } catch {
    return { valid: false, reason: 'workspace_root_missing', path: normalized };
  }

  const fullPath = resolve(rootReal, normalized);
  const relLexical = relative(rootReal, fullPath);
  if (!relLexical || relLexical.startsWith('..') || isAbsolute(relLexical)) {
    return { valid: false, reason: 'path_traversal_rejected', path: original };
  }

  let lstat;
  try {
    lstat = lstatSync(fullPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      if (allowMissing) {
        return {
          valid: true,
          relPath: relLexical.split(sep).join('/'),
          fullPath,
          realPath: null,
          exists: false,
          isTooLarge: false,
          size: 0
        };
      }
      return { valid: false, reason: 'file_not_found', path: normalized };
    }
    return { valid: false, reason: 'stat_failed', path: normalized };
  }

  // Resolve realpath (follows symlinks) and enforce containment + secret checks on target
  let targetReal;
  let targetStat = lstat;
  try {
    targetReal = realpathSync(fullPath);
    if (lstat.isSymbolicLink()) {
      targetStat = lstatSync(targetReal);
    }
  } catch (err) {
    if (err && err.code === 'ENOENT' && allowMissing) {
      return {
        valid: true,
        relPath: relLexical.split(sep).join('/'),
        fullPath,
        realPath: null,
        exists: false,
        isTooLarge: false,
        size: 0
      };
    }
    return { valid: false, reason: 'symlink_resolve_failed', path: normalized };
  }

  const relReal = relative(rootReal, targetReal);
  if (!relReal || relReal.startsWith('..') || isAbsolute(relReal)) {
    return { valid: false, reason: 'symlink_escape_rejected', path: normalized };
  }

  const posixReal = relReal.split(sep).join('/');
  if (isSecretOrSensitivePath(posixReal)) {
    return { valid: false, reason: 'secret_file_rejected', path: normalized };
  }

  if (!targetStat.isFile()) {
    return { valid: false, reason: 'not_a_regular_file', path: normalized };
  }

  const isTooLarge = targetStat.size > MAX_ANCHOR_FILE_BYTES;
  return {
    valid: true,
    relPath: relLexical.split(sep).join('/'),
    fullPath,
    realPath: targetReal,
    exists: true,
    isTooLarge,
    size: targetStat.size
  };
}

/**
 * Compute SHA-256 hex digest of a file with CRLF normalized to LF.
 */
export function hashFileNormalized(filePath) {
  const lst = lstatSync(filePath);
  if (lst.isSymbolicLink()) {
    throw new Error('refusing to hash a symlink');
  }
  if (!lst.isFile()) {
    throw new Error('refusing to hash a non-file');
  }
  const noFollow = constants.O_NOFOLLOW || 0;
  let buf;
  if (noFollow) {
    const fd = openSync(filePath, constants.O_RDONLY | noFollow);
    try {
      buf = Buffer.alloc(lst.size);
      let offset = 0;
      while (offset < buf.length) {
        const n = readSync(fd, buf, offset, buf.length - offset, offset);
        if (n <= 0) break;
        offset += n;
      }
      buf = buf.subarray(0, offset);
    } finally {
      closeSync(fd);
    }
  } else {
    buf = readFileSync(filePath);
  }
  // Normalize CRLF (\r\n) -> LF (\n) on raw bytes without corrupting non-UTF8 sequences
  let hasCrLf = false;
  for (let i = 0; i < buf.length - 1; i++) {
    if (buf[i] === 0x0d && buf[i + 1] === 0x0a) {
      hasCrLf = true;
      break;
    }
  }
  let normalized = buf;
  if (hasCrLf) {
    const out = Buffer.allocUnsafe(buf.length);
    let w = 0;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === 0x0d && i + 1 < buf.length && buf[i + 1] === 0x0a) {
        continue;
      }
      out[w++] = buf[i];
    }
    normalized = out.subarray(0, w);
  }
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

/**
 * Return current git HEAD SHA for `projectRoot`, or null outside a git repo.
 * Uses `execFileSync` (never a shell) matching src/git.js.
 */
export function getHeadGitSha(projectRoot) {
  if (!projectRoot || !existsSync(projectRoot)) return null;
  try {
    const out = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: projectRoot,
      encoding: 'utf8',
      timeout: 2000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    return /^[0-9a-f]{40}$/i.test(out) ? out : null;
  } catch {
    return null;
  }
}

/**
 * Extract existing repo-relative file path candidates from technical memory text.
 * Only runs for memories starting with a technical prefix (Decision:, Rule:, Config:, Stack:, etc.)
 * and caps output at `MAX_AUTO_ANCHORS` (5).
 */
export function detectAnchorPathsInContent(content, projectRoot) {
  if (!content || !projectRoot || !TECHNICAL_PREFIX_RE.test(String(content).trim())) {
    return [];
  }

  const text = String(content);
  const rawCandidates = [];

  // 1. Backticked path-like tokens (e.g. `src/auth/session.ts` or `package.json`)
  const backtickRe = /`([^`\r\n\s]{2,200})`/g;
  let m;
  while ((m = backtickRe.exec(text)) !== null) {
    const token = m[1].replace(/^['"]|['"]$/g, '');
    if (token.includes('/') || /\.[a-zA-Z0-9]{1,8}$/.test(token)) {
      rawCandidates.push(token);
    }
  }

  // 2. Unquoted tokens containing a slash + file extension (e.g. src/auth/session.ts)
  const plainPathRe = /(?:^|[\s(\[{"'])([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+\.[A-Za-z0-9]{1,10})(?=$|[\s)\]}"',:;!?])/g;
  while ((m = plainPathRe.exec(text)) !== null) {
    rawCandidates.push(m[1]);
  }

  const seen = new Set();
  const accepted = [];
  for (const cand of rawCandidates) {
    if (accepted.length >= MAX_AUTO_ANCHORS) break;
    // Skip URLs
    if (/^[a-z]+:\/\//i.test(cand)) continue;
    const check = validateAnchorPath(cand, projectRoot, { allowMissing: false });
    if (!check.valid || !check.exists || check.isTooLarge) continue;
    if (seen.has(check.relPath)) continue;
    seen.add(check.relPath);
    accepted.push(check);
  }
  return accepted;
}

/**
 * Build stored anchor records and non-blocking warnings for a memory write.
 *
 * Stored shape:
 *   [{ path, content_hash, git_sha, anchored_at }]
 */
export function resolveCodeAnchors(opts = {}) {
  try {
    return resolveCodeAnchorsUnsafe(opts);
  } catch (err) {
    return {
      anchors: [],
      warnings: [{ path: null, reason: `anchor_error: ${err.message}` }],
      json: null
    };
  }
}

function resolveCodeAnchorsUnsafe({ explicitAnchors = null, content = '', projectRoot = null, scope = 'project' } = {}) {
  const anchors = [];
  const warnings = [];

  const hasExplicit = Array.isArray(explicitAnchors) && explicitAnchors.length > 0;
  if (!projectRoot || !existsSync(projectRoot)) {
    if (hasExplicit) {
      warnings.push({ path: null, reason: 'workspace_root_unavailable' });
    }
    return { anchors, warnings, json: null };
  }

  let validated = [];
  if (hasExplicit) {
    const seen = new Set();
    const capped = explicitAnchors.slice(0, MAX_EXPLICIT_ANCHORS);
    if (explicitAnchors.length > MAX_EXPLICIT_ANCHORS) {
      warnings.push({
        path: null,
        reason: `max_anchors_exceeded (capped at ${MAX_EXPLICIT_ANCHORS})`
      });
    }
    for (const raw of capped) {
      const check = validateAnchorPath(raw, projectRoot, { allowMissing: false });
      if (!check.valid) {
        warnings.push({ path: String(raw), reason: check.reason });
        continue;
      }
      if (check.isTooLarge) {
        warnings.push({ path: check.relPath, reason: 'skipped_too_large' });
        continue;
      }
      if (seen.has(check.relPath)) continue;
      seen.add(check.relPath);
      validated.push(check);
    }
  } else if (scope === 'project') {
    // Auto-detect only for project-scoped technical memories (never global preferences)
    validated = detectAnchorPathsInContent(content, projectRoot);
  }

  if (validated.length === 0) {
    return { anchors: [], warnings, json: null };
  }

  const gitSha = getHeadGitSha(projectRoot);
  const now = Date.now();
  for (const item of validated) {
    try {
      const contentHash = hashFileNormalized(item.realPath || item.fullPath);
      anchors.push({
        path: item.relPath,
        content_hash: contentHash,
        git_sha: gitSha,
        anchored_at: now
      });
    } catch (err) {
      warnings.push({ path: item.relPath, reason: `hash_failed: ${err.message}` });
    }
  }

  return {
    anchors,
    warnings,
    json: anchors.length > 0 ? JSON.stringify(anchors) : null
  };
}

/**
 * Parse a memory's stored `code_anchors` column safely.
 */
export function parseStoredAnchors(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Check a single memory's code anchors against live files in `projectRoot`.
 * Uses `hashCache` (a `Map` scoped to a single read request) so repeated files
 * are hashed at most once per recall.
 *
 * Returns `null` when fresh or unanchored, or a staleness metadata object:
 *   - `{ stale: true, stale_reason: 'file_modified'|'file_deleted'|'anchor_unverifiable', stale_paths: [...] }`
 *   - `{ stale_reason: 'skipped_too_large', skipped_paths: [...] }` (not marked stale)
 *
 * Anchors that fail recall-time validation (symlink escape, secret swap, stat
 * failure) are treated as stale with `anchor_unverifiable`. The rejected target
 * is never read or hashed. `workspace_root_missing` still returns no flag.
 */
export function evaluateMemoryStaleness(memory, projectRoot, hashCache = new Map()) {
  if (!memory || !projectRoot) return null;
  const anchors = parseStoredAnchors(memory.code_anchors);
  if (anchors.length === 0) return null;

  const modifiedPaths = [];
  const deletedPaths = [];
  const unverifiablePaths = [];
  const tooLargePaths = [];

  for (const anchor of anchors) {
    if (!anchor || typeof anchor.path !== 'string' || !anchor.content_hash) continue;
    const cacheKey = `${projectRoot}::${anchor.path}`;
    let fileState = hashCache.get(cacheKey);
    if (!fileState) {
      const check = validateAnchorPath(anchor.path, projectRoot, { allowMissing: true });
      if (!check.valid) {
        fileState = check.reason === 'workspace_root_missing'
          ? { status: 'root_missing', reason: check.reason }
          : { status: 'rejected', reason: check.reason };
      } else if (!check.exists) {
        fileState = { status: 'missing' };
      } else if (check.isTooLarge) {
        fileState = { status: 'too_large' };
      } else {
        try {
          fileState = { status: 'ok', hash: hashFileNormalized(check.realPath || check.fullPath) };
        } catch {
          fileState = { status: 'missing' };
        }
      }
      hashCache.set(cacheKey, fileState);
    }

    if (fileState.status === 'root_missing') {
      return null;
    } else if (fileState.status === 'missing') {
      deletedPaths.push(anchor.path);
    } else if (fileState.status === 'rejected') {
      unverifiablePaths.push(anchor.path);
    } else if (fileState.status === 'too_large') {
      tooLargePaths.push(anchor.path);
    } else if (fileState.status === 'ok' && fileState.hash !== anchor.content_hash) {
      modifiedPaths.push(anchor.path);
    }
  }

  if (modifiedPaths.length > 0 || deletedPaths.length > 0 || unverifiablePaths.length > 0) {
    const staleReason = modifiedPaths.length > 0
      ? 'file_modified'
      : deletedPaths.length > 0
        ? 'file_deleted'
        : 'anchor_unverifiable';
    return {
      stale: true,
      stale_reason: staleReason,
      stale_paths: [...modifiedPaths, ...deletedPaths, ...unverifiablePaths]
    };
  }

  if (tooLargePaths.length > 0) {
    return {
      stale_reason: 'skipped_too_large',
      skipped_paths: tooLargePaths
    };
  }

  return null;
}

/**
 * Decorate an array of memory objects (or a single memory) with staleness fields
 * using a single shared per-request hash cache. Fresh/unanchored memories are untouched.
 */
export function annotateStaleness(memory, projectRoot, hashCache = new Map()) {
  if (!memory) return memory;
  const info = evaluateMemoryStaleness(memory, projectRoot, hashCache);
  if (!info) return memory;
  return { ...memory, ...info };
}

export function annotateStalenessList(memories, projectRoot) {
  if (!Array.isArray(memories) || memories.length === 0) return memories;
  const hashCache = new Map();
  return memories.map(m => annotateStaleness(m, projectRoot, hashCache));
}

/**
 * Format the `[stale — verify against <path>]` warning prefix for injected context.
 */
export function formatStalePrefix(memory) {
  if (!memory || !memory.stale || !Array.isArray(memory.stale_paths) || memory.stale_paths.length === 0) {
    return '';
  }
  return `[stale — verify against ${memory.stale_paths.join(', ')}] `;
}

/**
 * fs-secure.js — user-only permissions for ScopeKeep data and key files.
 *
 * POSIX: directories 0700, secret files 0600.
 * Windows: best-effort ACL restriction to the current user via icacls.
 */

import { execFileSync } from 'child_process';
import { chmodSync, mkdirSync } from 'fs';

export const PRIVATE_DIR_MODE = 0o700;
export const PRIVATE_FILE_MODE = 0o600;

function restrictWindowsAcl(targetPath, { directory = false } = {}) {
  if (process.platform !== 'win32') return;
  const user = process.env.USERNAME || process.env.USER;
  if (!user) return;
  const grant = directory ? `${user}:(OI)(CI)F` : `${user}:F`;
  try {
    execFileSync('icacls', [targetPath, '/inheritance:r', '/grant:r', grant], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 5000
    });
  } catch (_) {
    // Best-effort: some CI/sandbox accounts cannot rewrite ACLs.
  }
}

export function ensurePrivateDir(dirPath) {
  mkdirSync(dirPath, { recursive: true, mode: PRIVATE_DIR_MODE });
  try { chmodSync(dirPath, PRIVATE_DIR_MODE); } catch (_) {}
  restrictWindowsAcl(dirPath, { directory: true });
  return dirPath;
}

export function restrictPrivateFile(filePath) {
  try { chmodSync(filePath, PRIVATE_FILE_MODE); } catch (_) {}
  restrictWindowsAcl(filePath, { directory: false });
  return filePath;
}

export function restrictPrivateDir(dirPath) {
  try { chmodSync(dirPath, PRIVATE_DIR_MODE); } catch (_) {}
  restrictWindowsAcl(dirPath, { directory: true });
  return dirPath;
}

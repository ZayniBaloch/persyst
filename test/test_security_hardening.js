import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEMP_RM_OPTS = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };

function modeBits(filePath) {
  return statSync(filePath).mode & 0o777;
}

test('#60 private dirs and key files use user-only POSIX modes', async () => {
  const { ensurePrivateDir, restrictPrivateFile } = await import('../src/fs-secure.js');
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-sec-mode-'));
  try {
    const dir = join(base, 'data');
    ensurePrivateDir(dir);
    const key = join(dir, 'scopekeep.key');
    writeFileSync(key, 'abc\n', { mode: 0o644 });
    restrictPrivateFile(key);
    if (process.platform !== 'win32') {
      assert.equal(modeBits(dir), 0o700);
      assert.equal(modeBits(key), 0o600);
    }
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#60 hashFileNormalized refuses to follow a symlink', async () => {
  const { hashFileNormalized } = await import('../src/anchors.js');
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-sec-hash-'));
  try {
    const target = join(base, 'target.txt');
    const link = join(base, 'link.txt');
    writeFileSync(target, 'hello\n');
    try {
      symlinkSync(target, link);
    } catch (_) {
      if (process.platform === 'win32') return;
      throw new Error('symlink creation failed');
    }
    assert.throws(() => hashFileNormalized(link), /symlink|ELOOP|EPERM/);
    assert.match(hashFileNormalized(target), /^[0-9a-f]{64}$/);
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#60 add_memory redacts secrets before persistence', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-sec-redact-'));
  const homeDir = join(base, 'home');
  const ws = join(base, 'ws');
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(ws, { recursive: true });
  const secret = 'ghp_abcdefghijklmnopqrstuvwxyz1234567890ABCD';
  const dbUrl = pathToFileURL(join(REPO, 'src', 'database.js')).href;
  const script = `
    import { insertMemory, getMemory, closeDatabase } from ${JSON.stringify(dbUrl)};
    const id = insertMemory(${JSON.stringify('github token ' + secret)}, 1.0, { source_type: 'agent' }, 'shared');
    const row = getMemory(id);
    closeDatabase();
    console.log(JSON.stringify({ id, content: row?.content || row }));
  `;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ws,
    encoding: 'utf8',
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOME: homeDir,
      USERPROFILE: homeDir,
      SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
      SCOPEKEEP_WORKSPACE_ROOT: ws,
      SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
      SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1'
    }
  });
  try {
    assert.equal(run.status, 0, run.stderr);
    const parsed = JSON.parse(run.stdout.trim().split('\n').pop());
    const stored = typeof parsed.content === 'string' ? parsed.content : JSON.stringify(parsed.content);
    assert.doesNotMatch(stored, new RegExp(secret), `secret must be redacted before persistence: ${stored}`);
    assert.match(stored, /REDACTED/);
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

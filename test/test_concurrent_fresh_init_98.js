import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeWorkspaceId } from '../src/workspace.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '..');
const INDEX_JS = join(REPO, 'index.js');
const TEMP_RM_OPTS = { recursive: true, force: true, maxRetries: 6, retryDelay: 150 };

function runConcurrentMcpClient({ label, cwd, env, scope, marker, timeoutMs = 25000 }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [INDEX_JS], {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });

    let stdoutBuf = '';
    let stderr = '';
    const pending = new Map();
    let nextId = 1;
    let settled = false;

    const cleanup = () => {
      try { child.stdin.end(); } catch (_) {}
      try { child.kill('SIGTERM'); } catch (_) {}
      setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} }, 500).unref?.();
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectPromise(err);
    };

    child.on('error', (err) => fail(new Error(`[${label}] spawn error: ${err.message}`)));
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.stdout.on('data', (d) => {
      stdoutBuf += d.toString('utf8');
      let idx;
      while ((idx = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, idx).trim();
        stdoutBuf = stdoutBuf.slice(idx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg && Object.prototype.hasOwnProperty.call(msg, 'id') && pending.has(msg.id)) {
            const cb = pending.get(msg.id);
            pending.delete(msg.id);
            cb(msg);
          }
        } catch (parseErr) {
          fail(new Error(`[${label}] non-JSON stdout line: ${line}`));
          return;
        }
      }
    });

    child.on('exit', (code, signal) => {
      if (!settled && pending.size > 0) {
        fail(new Error(`[${label}] exited prematurely (code=${code}, signal=${signal}). stderr:\n${stderr}`));
      }
    });

    const rpc = (method, params) => new Promise((res, rej) => {
      const id = nextId++;
      const t = setTimeout(() => {
        pending.delete(id);
        rej(new Error(`[${label}] timeout on ${method}. stderr:\n${stderr}`));
      }, timeoutMs);
      pending.set(id, (msg) => {
        clearTimeout(t);
        res(msg);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

    (async () => {
      try {
        const init = await rpc('initialize', {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: label, version: '1.0.0' }
        });
        assert.ok(init.result?.serverInfo, `[${label}] initialize failed: ${JSON.stringify(init)}`);
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

        const list = await rpc('tools/list', {});
        assert.equal(list.result?.tools?.length, 8, `[${label}] expected 8 core tools`);

        const add = await rpc('tools/call', {
          name: 'add_memory',
          arguments: {
            content: `Decision: ${marker} concurrent fresh init test`,
            scope
          }
        });
        assert.equal(add.result?.isError, undefined, `[${label}] add_memory isError: ${JSON.stringify(add)}`);
        const addText = add.result?.content?.[0]?.text || '';
        assert.doesNotMatch(addText, /"error"\s*:/i, `[${label}] add_memory error: ${addText}`);
        assert.doesNotMatch(stderr, /SQLITE_NOTADB|file is not a database/i, `[${label}] stderr had SQLITE_NOTADB:\n${stderr}`);

        const search = await rpc('tools/call', {
          name: 'search_memories',
          arguments: { query: marker, scope }
        });
        assert.equal(search.result?.isError, undefined, `[${label}] search_memories isError: ${JSON.stringify(search)}`);
        assert.match(search.result?.content?.[0]?.text || '', new RegExp(marker));

        settled = true;
        cleanup();
        resolvePromise({ marker });
      } catch (err) {
        fail(err);
      }
    })();
  });
}

function assertEncryptedDb(dbPath) {
  assert.equal(existsSync(dbPath), true, `Expected DB file at ${dbPath}`);
  const header = readFileSync(dbPath).subarray(0, 16).toString('binary');
  assert.notEqual(header, 'SQLite format 3\u0000', `DB at ${dbPath} must be encrypted on disk`);
}

test('#98 N=3 MCP servers starting simultaneously on fresh encrypted workspace succeed across 10 iterations', { timeout: 180000 }, async () => {
  const ITERATIONS = 10;
  const CONCURRENCY = 3;

  for (let iter = 0; iter < ITERATIONS; iter++) {
    const base = mkdtempSync(join(tmpdir(), `scopekeep-98-proj-${iter}-`));
    const home = join(base, 'home');
    const ws = join(base, 'ws');
    const skDir = join(home, '.scopekeep');
    mkdirSync(home, { recursive: true });
    mkdirSync(ws, { recursive: true });

    const env = {
      ...process.env,
      NODE_ENV: 'production',
      HOME: home,
      USERPROFILE: home,
      SCOPEKEEP_DIR: skDir,
      SCOPEKEEP_WORKSPACE_ROOT: ws,
      SCOPEKEEP_DISABLE_DB_ENCRYPTION: '0',
      SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1'
    };

    try {
      const markers = Array.from({ length: CONCURRENCY }, (_, i) => `FreshProj98_iter${iter}_proc${i}`);
      await Promise.all(
        markers.map((marker, i) =>
          runConcurrentMcpClient({
            label: `proj-iter${iter}-p${i}`,
            cwd: ws,
            env,
            scope: 'project',
            marker
          })
        )
      );

      const wsId = computeWorkspaceId(ws);
      const dbPath = join(skDir, 'workspaces', wsId, 'scopekeep.db');
      assertEncryptedDb(dbPath);

      // Verify the encrypted DB holds every single row written by all 3 concurrent processes
      const verifyChild = spawn(process.execPath, [INDEX_JS], {
        cwd: ws,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      });
      await new Promise((res, rej) => {
        let buf = '';
        const pending = new Map();
        let nextId = 1;
        verifyChild.stdout.on('data', d => {
          buf += d.toString('utf8');
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (!line) continue;
            const m = JSON.parse(line);
            if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
          }
        });
        const rpc = (method, params) => new Promise((r, j) => {
          const id = nextId++;
          const t = setTimeout(() => j(new Error(`verify timeout on ${method}`)), 15000);
          pending.set(id, m => { clearTimeout(t); r(m); });
          verifyChild.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
        });
        (async () => {
          try {
            await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'verify-98', version: '1.0' } });
            verifyChild.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
            for (const marker of markers) {
              const found = await rpc('tools/call', { name: 'search_memories', arguments: { query: marker, scope: 'project' } });
              assert.equal(found.result?.isError, undefined, JSON.stringify(found));
              assert.match(found.result?.content?.[0]?.text || '', new RegExp(marker), `missing ${marker}`);
            }
            verifyChild.kill();
            res();
          } catch (e) {
            verifyChild.kill();
            rej(e);
          }
        })();
      });
    } finally {
      rmSync(base, TEMP_RM_OPTS);
    }
  }
});

test('#98 N=3 MCP servers writing scope=global simultaneously on a fresh HOME succeed without SQLITE_NOTADB', { timeout: 120000 }, async () => {
  const ITERATIONS = 3;
  const CONCURRENCY = 3;

  for (let iter = 0; iter < ITERATIONS; iter++) {
    const base = mkdtempSync(join(tmpdir(), `scopekeep-98-global-${iter}-`));
    const home = join(base, 'home');
    const ws = join(base, 'ws');
    const skDir = join(home, '.scopekeep');
    mkdirSync(home, { recursive: true });
    mkdirSync(ws, { recursive: true });

    const env = {
      ...process.env,
      NODE_ENV: 'production',
      HOME: home,
      USERPROFILE: home,
      SCOPEKEEP_DIR: skDir,
      SCOPEKEEP_WORKSPACE_ROOT: ws,
      SCOPEKEEP_DISABLE_DB_ENCRYPTION: '0',
      SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1'
    };

    try {
      const markers = Array.from({ length: CONCURRENCY }, (_, i) => `FreshGlobal98_iter${iter}_proc${i}`);
      await Promise.all(
        markers.map((marker, i) =>
          runConcurrentMcpClient({
            label: `global-iter${iter}-p${i}`,
            cwd: ws,
            env,
            scope: 'global',
            marker
          })
        )
      );

      const globalDbPath = join(skDir, 'global', 'scopekeep-global.db');
      assertEncryptedDb(globalDbPath);

      const wsDirs = readdirSync(join(skDir, 'workspaces'));
      assert.equal(wsDirs.length, 1);
      assertEncryptedDb(join(skDir, 'workspaces', wsDirs[0], 'scopekeep.db'));
    } finally {
      rmSync(base, TEMP_RM_OPTS);
    }
  }
});

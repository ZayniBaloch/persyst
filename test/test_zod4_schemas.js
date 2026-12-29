#!/usr/bin/env node

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_JS = join(REPO, 'index.js');
const TEMP_RM_OPTS = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };

const EXPECTED_CORE_TOOLS = [
  'add_memory',
  'save_conversation_insights',
  'search_memories',
  'get_memory',
  'update_memory',
  'delete_memory',
  'get_memory_history',
  'get_optimized_context'
];

const EXPECTED_FULL_TOOLS = [
  'add_memory',
  'save_conversation_insights',
  'search_memories',
  'get_memory',
  'update_memory',
  'delete_memory',
  'get_recent_memories',
  'get_memories_as_of',
  'get_important_memories',
  'ingest_git_commits',
  'add_entity',
  'link_entity_memory',
  'search_by_entity',
  'get_memory_history',
  'get_agent_stats',
  'export_audit_log',
  'verify_attestation',
  'get_file_history',
  'watch_git_repo',
  'get_optimized_context',
  'consolidate_memories',
  'get_token_savings',
  'optimize_token_budget'
];

const EXPECTED_COMPACT_TOOLS = [
  'add_memory',
  'save_conversation_insights',
  'search_memories',
  'delete_memory',
  'get_file_history',
  'scopekeep_advanced'
];

function startMcp(ws, homeDir, profile) {
  const child = spawn(process.execPath, [INDEX_JS, '--profile', profile], {
    cwd: ws,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOME: homeDir,
      USERPROFILE: homeDir,
      SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
      SCOPEKEEP_WORKSPACE_ROOT: ws,
      SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
      SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1'
    },
    stdio: ['pipe', 'pipe', 'pipe']
  });

  let buf = '';
  let stderr = '';
  let nextId = 1;
  const pending = new Map();
  child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
  child.stdout.on('data', chunk => {
    buf += chunk.toString('utf8');
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      } catch (_) {}
    }
  });

  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`MCP ${method} timeout; stderr=${stderr.slice(-400)}`));
    }, 20000);
    pending.set(id, msg => {
      clearTimeout(timer);
      resolve(msg);
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });

  return {
    async init() {
      const res = await rpc('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'zod4-schema-test', version: '1.0' }
      });
      assert.equal(res.error, undefined, JSON.stringify(res));
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    },
    rpc,
    async close() {
      try { child.stdin.end(); } catch (_) {}
      try { child.kill('SIGTERM'); } catch (_) {}
      await new Promise(resolve => {
        if (child.exitCode !== null || child.signalCode) return resolve();
        const t = setTimeout(() => {
          try { child.kill('SIGKILL'); } catch (_) {}
          resolve();
        }, 2000);
        child.once('exit', () => { clearTimeout(t); resolve(); });
      });
    }
  };
}

test('#63 installed zod version is >= 4.6.6 (GHSA-mrhx-c7xc-m3w5 patched)', () => {
  const require = createRequire(import.meta.url);
  const zodPkg = JSON.parse(readFileSync(require.resolve('zod/package.json'), 'utf8'));
  const [major, minor, patch] = zodPkg.version.split('.').map(Number);
  assert.ok(
    major > 4 || (major === 4 && (minor > 6 || (minor === 6 && patch >= 6))),
    `expected zod >= 4.6.6, got ${zodPkg.version}`
  );
});

test('#63 Zod 4 preserves all MCP tool names, parameter keys, defaults, and JSON schemas across core, full, and compact profiles', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-zod4-schemas-'));
  const homeDir = join(base, 'home');
  const ws = join(base, 'ws');
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(ws, { recursive: true });

  try {
    for (const [profile, expectedNames] of [
      ['core', EXPECTED_CORE_TOOLS],
      ['full', EXPECTED_FULL_TOOLS],
      ['compact', EXPECTED_COMPACT_TOOLS]
    ]) {
      const mcp = startMcp(ws, homeDir, profile);
      try {
        await mcp.init();
        const listed = await mcp.rpc('tools/list', {});
        const tools = listed.result?.tools || [];
        assert.deepEqual(tools.map(t => t.name), expectedNames, `${profile} tool names drifted`);

        for (const tool of tools) {
          assert.equal(tool.inputSchema?.type, 'object', `${tool.name} schema must be an object`);
          const props = tool.inputSchema?.properties || {};
          for (const [paramName, propSchema] of Object.entries(props)) {
            assert.equal(typeof propSchema.description, 'string', `${tool.name}.${paramName} missing description`);
            assert.ok(propSchema.description.length > 0, `${tool.name}.${paramName} empty description`);
          }
        }

        if (profile === 'full') {
          const byName = new Map(tools.map(t => [t.name, t]));
          const addMem = byName.get('add_memory').inputSchema;
          assert.deepEqual(Object.keys(addMem.properties).sort(), [
            'agent_id', 'anchors', 'auto_supersede', 'content', 'file_paths', 'importance', 'scope', 'session_id', 'shared'
          ]);
          assert.deepEqual(addMem.required, ['content']);
          assert.equal(addMem.properties.importance.default, 1);
          assert.equal(addMem.properties.shared.default, true);
          assert.equal(addMem.properties.scope.default, 'project');

          const asOf = byName.get('get_memories_as_of').inputSchema;
          assert.deepEqual(asOf.properties.as_of.type, ['string', 'number'], 'z.union should emit string|number type for as_of');
          assert.deepEqual(asOf.required, ['as_of']);
        }

        if (profile === 'compact') {
          const router = tools.find(t => t.name === 'scopekeep_advanced');
          assert.deepEqual(router.inputSchema.required, ['action']);
          assert.equal(router.inputSchema.properties.args.type, 'object');
          assert.deepEqual(router.inputSchema.properties.args.default, {});
          assert.ok(router.inputSchema.properties.action.enum.includes('help'));
          assert.ok(router.inputSchema.properties.action.enum.includes('get_recent_memories'));
        }
      } finally {
        await mcp.close();
      }
    }
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#63 Zod 4 validates tool arguments, formats invalid args errors, and round-trips stored memories', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-zod4-roundtrip-'));
  const homeDir = join(base, 'home');
  const ws = join(base, 'ws');
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(ws, { recursive: true });

  const mcp = startMcp(ws, homeDir, 'compact');
  try {
    await mcp.init();

    // Valid add_memory round-trip
    const addedMsg = await mcp.rpc('tools/call', {
      name: 'add_memory',
      arguments: { content: 'Decision: Zod4RoundTrip8812 keep stored memory format identical' }
    });
    assert.equal(addedMsg.error, undefined);
    const added = JSON.parse(addedMsg.result.content[0].text);
    assert.equal(added.success, true);
    assert.equal(added.scope, 'project');
    assert.match(added.ref, /^project:\d+$/);

    // Invalid add_memory importance (> 1) rejected by Zod 4
    const badAdd = await mcp.rpc('tools/call', {
      name: 'add_memory',
      arguments: { content: 'invalid importance', importance: 2 }
    });
    assert.ok(badAdd.error || badAdd.result?.isError, `expected validation failure, got ${JSON.stringify(badAdd)}`);

    // Router call via scopekeep_advanced using z.record(z.string(), z.unknown())
    const gotMsg = await mcp.rpc('tools/call', {
      name: 'scopekeep_advanced',
      arguments: { action: 'get_memory', args: { ref: added.ref } }
    });
    const got = JSON.parse(gotMsg.result.content[0].text);
    assert.equal(got.content, 'Decision: Zod4RoundTrip8812 keep stored memory format identical');
    assert.equal(got.ref, added.ref);

    // Router validation failure returns structured error with expected_params
    const badRouter = await mcp.rpc('tools/call', {
      name: 'scopekeep_advanced',
      arguments: { action: 'get_recent_memories', args: { limit: 0 } }
    });
    const badRouterBody = JSON.parse(badRouter.result.content[0].text);
    assert.match(badRouterBody.error, /Invalid args for get_recent_memories/);
    assert.ok(Array.isArray(badRouterBody.expected_params));
  } finally {
    await mcp.close();
    rmSync(base, TEMP_RM_OPTS);
  }
});

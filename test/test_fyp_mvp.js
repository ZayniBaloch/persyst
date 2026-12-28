import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { evaluateContradictionPair } from '../src/contradiction-detector.js';
import { writeClaudeDesktopConfig } from '../bin/init.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');

test('Persyst 30% FYP MVP: RRF (k=60), Auto-Supersession (M3), and Claude Desktop MCP Flow', async (t) => {
  await t.test('1. Stage-2 contradiction rules distinguish polarity, antonyms, and slot changes from elaborations', () => {
    const vueToReact = evaluateContradictionPair(
      'Frontend uses Vue 3 for UI components.',
      'Frontend migrated to React 19 for UI components.',
      0.84
    );
    assert.equal(vueToReact.contradicts, true);
    assert.equal(vueToReact.rule, 'key_term_substitution');

    const polarityFlip = evaluateContradictionPair(
      'Enable HTTP response caching on API routes.',
      'Disable HTTP response caching on API routes.',
      0.88
    );
    assert.equal(polarityFlip.contradicts, true);

    const elaboration = evaluateContradictionPair(
      'Backend uses SQLite with WAL mode.',
      'Backend uses SQLite with WAL mode and foreign key constraints.',
      0.86
    );
    assert.equal(elaboration.contradicts, false);
  });

  await t.test('2. writeClaudeDesktopConfig merges scopekeep MCP server while preserving existing preferences', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'persyst-claude-desktop-'));
    const cfgPath = join(tempDir, 'claude_desktop_config.json');
    writeFileSync(cfgPath, JSON.stringify({ isHardwareAccelerationDisabled: true, preferences: { sidebarMode: 'chat' } }), 'utf8');

    try {
      writeClaudeDesktopConfig('persyst', REPO_ROOT, cfgPath);
      const updated = JSON.parse(readFileSync(cfgPath, 'utf8'));
      assert.equal(updated.isHardwareAccelerationDisabled, true);
      assert.equal(updated.preferences.sidebarMode, 'chat');
      assert.ok(updated.mcpServers.scopekeep, 'scopekeep server entry must exist');
      assert.equal(updated.mcpServers.scopekeep.env.SCOPEKEEP_SEARCH_MODE, 'rrf');
      assert.equal(updated.mcpServers.scopekeep.env.SCOPEKEEP_AUTO_SUPERSEDE, '1');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  await t.test('3. End-to-end stdio MCP session saves conversation insights, supersedes stale facts, and feeds context via RRF', async () => {
    const tempScopeDir = mkdtempSync(join(tmpdir(), 'persyst-mcp-e2e-'));
    const tempDbPath = join(tempScopeDir, 'persyst-e2e.db');

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [join(REPO_ROOT, 'index.js')],
      env: {
        ...process.env,
        NODE_ENV: 'production',
        SCOPEKEEP_DIR: tempScopeDir,
        SCOPEKEEP_DB: tempDbPath,
        SCOPEKEEP_DISABLE_DB_ENCRYPTION: '1',
        SCOPEKEEP_WORKSPACE_ROOT: REPO_ROOT,
        SCOPEKEEP_TOOL_PROFILE: 'full',
        PERSYST_PROJECT: 'persyst-demo',
        PERSYST_AUTO_SUPERSEDE: '1',
        PERSYST_SEARCH_MODE: 'rrf'
      }
    });

    const client = new Client({ name: 'claude-desktop-sim', version: '1.0.0' });
    await client.connect(transport);

    try {
      // 1. Save initial conversation insights from Claude Desktop
      const save1 = await client.callTool({
        name: 'save_conversation_insights',
        arguments: {
          insights: [
            'Decision: Frontend uses Vue 3 for dashboard components.',
            'Config: getUserById endpoint enforces rate limit of 60 requests per minute.'
          ],
          agent_id: 'claude-desktop',
          session_id: 'chat-session-1'
        }
      });
      const saveData1 = JSON.parse(save1.content[0].text);
      assert.equal(saveData1.success, true);
      assert.equal(saveData1.stored_count, 2);

      // Pause briefly so we have a clean timestamp between t1 and t2 for time-travel check
      await new Promise(r => setTimeout(r, 1100));
      const timeBetween = Date.now();
      await new Promise(r => setTimeout(r, 1100));

      // 2. Save updated insight in a later conversation that supersedes Vue 3 -> React 19
      const save2 = await client.callTool({
        name: 'save_conversation_insights',
        arguments: {
          insights: ['Decision: Frontend migrated to React 19 for dashboard components.'],
          agent_id: 'claude-desktop',
          session_id: 'chat-session-2'
        }
      });
      const saveData2 = JSON.parse(save2.content[0].text);
      assert.equal(saveData2.success, true);
      assert.equal(saveData2.superseded_count, 1, 'Vue 3 decision should be superseded automatically');

      // 3. Feed current-state data back to Claude via RRF search (Vue 3 must NOT leak; React 19 returned!)
      const searchCurrent = await client.callTool({
        name: 'search_memories',
        arguments: {
          query: 'Which frontend framework is used for dashboard components?',
          limit: 5,
          mode: 'rrf',
          agent_id: 'claude-desktop'
        }
      });
      const currentData = JSON.parse(searchCurrent.content[0].text);
      assert.ok(currentData.results.some(r => r.content.includes('React 19')), 'Active React 19 insight returned');
      assert.ok(!currentData.results.some(r => r.content.includes('Vue 3')), 'Superseded Vue 3 insight filtered out');
      assert.ok(currentData.attestation?.signature, 'Ed25519 retrieval attestation attached');

      // 4. Exact lexical identifier query via RRF (getUserById)
      const searchLexical = await client.callTool({
        name: 'search_memories',
        arguments: {
          query: 'getUserById',
          limit: 3,
          mode: 'rrf',
          agent_id: 'claude-desktop'
        }
      });
      const lexicalData = JSON.parse(searchLexical.content[0].text);
      assert.ok(lexicalData.results[0].content.includes('getUserById'), 'Exact lexical identifier ranked #1 by RRF');

      // 5. Point-in-time query (as_of = timeBetween) recovers historical Vue 3 decision
      const asOfRes = await client.callTool({
        name: 'get_memories_as_of',
        arguments: {
          as_of: new Date(timeBetween).toISOString(),
          limit: 10,
          agent_id: 'claude-desktop'
        }
      });
      const asOfData = JSON.parse(asOfRes.content[0].text);
      assert.ok(asOfData.memories.some(m => m.content.includes('Vue 3')), 'Time-travel query recovers Vue 3 at t1');
      assert.ok(!asOfData.memories.some(m => m.content.includes('React 19')), 'React 19 did not exist yet at t1');

      // 6. Verify cryptographic audit chain
      const verifyRes = await client.callTool({
        name: 'verify_attestation',
        arguments: { attestation_id: currentData.attestation.attestation_id }
      });
      const verifyData = JSON.parse(verifyRes.content[0].text);
      assert.equal(verifyData.valid, true, 'Ed25519 + SHA-256 chain must verify');
    } finally {
      await client.close();
      rmSync(tempScopeDir, { recursive: true, force: true });
    }
  });
});

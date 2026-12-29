/**
 * server.js — MCP Server, Local HTTP Gateway & Swarm Hub
 *
 * Creates the MCP server, registers all tools, and connects via stdio.
 * Also runs a local HTTP/JSON Gateway on port 4321 (configurable) to support:
 *   - Agentic swarms without subprocess overhead
 *   - IDE context injection via /system-prompt
 *   - Real-time event streaming via SSE (/events)
 *   - Batch operations for high-throughput swarm agents
 *   - Optional API key authentication for remote/multi-host setups
 *
 * Environment variables:
 *   PORT             — HTTP gateway port (default: 4321)
 *   PERSYST_HOST     — Bind address (default: 127.0.0.1, use 0.0.0.0 for Docker/remote)
 *   PERSYST_API_KEY  — Optional auth token. If set, all endpoints require it;
 *                      /health returns liveness only without it. Endpoints require
 *                      Authorization: Bearer <token>
 *
 * All logging goes to stderr via console.error().
 */

import http from 'http';
import crypto from 'crypto';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { ensurePrivateDir, restrictPrivateFile } from './fs-secure.js';
import { dirname, join } from 'path';
import { createRequire } from 'module';
import { URL } from 'url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerTools, cleanupWatchers, addMemoryInternal, executeToolInternal, resolveToolsetMode } from './tools.js';
import {
  applyTemporalDecay,
  closeDatabase,
  verifyDatabaseStartup,
  getActiveMemoryCount,
  getNamespaceStats,
  getContentStats,
  getNamespaceContentStats,
  getAllAgentStats,
  getAttestationsByDateRange
} from './database.js';
import { consolidateMemories, searchHybrid, getOptimizedContext } from './search.js';
import { startWatcher, stopWatcher } from './watcher.js';
import { verifyChainIntegrity } from './attestation.js';
import { memoryEventBus } from './events.js';
import { logInfo } from './text-utils.js';
import { getGatewayTokenPath } from './paths.js';
import { getServerInstructions } from './server-instructions.js';

const require = createRequire(import.meta.url);
const { version: SERVER_VERSION } = require('../package.json');
const SERVICE_ID = 'scopekeep';
const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

function getGatewayToken(configuredToken) {
  if (configuredToken) return configuredToken;

  const tokenPath = getGatewayTokenPath();
  ensurePrivateDir(dirname(tokenPath));

  if (existsSync(tokenPath)) {
    const existing = readFileSync(tokenPath, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }

  const generated = crypto.randomBytes(32).toString('hex');
  writeFileSync(tokenPath, `${generated}\n`, { encoding: 'utf8', mode: 0o600 });
  restrictPrivateFile(tokenPath);
  return generated;
}

import { getEnv, isEnvEnabled } from './env.js';

function tokenMatches(actual, expected) {
  if (!actual || !expected) return false;
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

function getAllowedOrigins() {
  return new Set((getEnv('SCOPEKEEP_ALLOWED_ORIGINS', '') || '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean));
}

// Track server birth time for uptime reporting
const SERVER_START_TIME = Date.now();

// Active SSE client response objects
const sseClients = new Set();

// ============================================================
// SYSTEM PROMPT FORMATTER
// ============================================================

/**
 * Format optimized context data into a structured system-prompt block.
 * Supports three output formats: 'text', 'markdown', 'json'.
 *
 * @param {Object} contextData - Result from getOptimizedContext()
 * @param {string} format - 'text' | 'markdown' | 'json'
 * @param {string|null} agentId
 * @returns {string}
 */
function formatSystemPrompt(contextData, format, agentId) {
  const { memories, suggested_actions } = contextData;
  const now = new Date().toLocaleString('en-US', { hour12: false }).replace(',', '');
  const count = memories.length;

  if (format === 'json') {
    return JSON.stringify({ ...contextData, generated_at: new Date().toISOString() }, null, 2);
  }

  // Group memories by category prefix
  const groups = {
    'Rules & Conventions': [],
    'Architecture & Stack': [],
    'Decisions': [],
    'Preferences': [],
    'Context': []
  };

  for (const m of memories) {
    const c = m.content;
    if (/^(?:Rule|Config):/i.test(c)) groups['Rules & Conventions'].push(c);
    else if (/^(?:Stack|Architecture):/i.test(c)) groups['Architecture & Stack'].push(c);
    else if (/^Decision:/i.test(c)) groups['Decisions'].push(c);
    else if (/^Preference:/i.test(c)) groups['Preferences'].push(c);
    else groups['Context'].push(c);
  }

  if (format === 'markdown') {
    let md = `# ScopeKeep Memory Context\n`;
    md += `> ${count} memories | Updated: ${now}`;
    if (agentId) md += ` | Agent: \`${agentId}\``;
    md += '\n\n';

    for (const [section, items] of Object.entries(groups)) {
      if (items.length === 0) continue;
      md += `## ${section}\n`;
      for (const item of items) md += `- ${item}\n`;
      md += '\n';
    }

    if (suggested_actions.length > 0) {
      md += `## Suggested Actions\n`;
      for (const a of suggested_actions) md += `- ${a}\n`;
      md += '\n';
    }

    md += `---\n*Refresh: \`curl http://127.0.0.1:4321/system-prompt?format=markdown\`*\n`;
    return md;
  }

  // Plain text (default) — safe to paste into any IDE custom instructions
  let text = `=== PERSYST MEMORY CONTEXT ===\n`;
  text += `Updated: ${now} | ${count} memories`;
  if (agentId) text += ` | Agent: ${agentId}`;
  text += '\n\n';

  for (const [section, items] of Object.entries(groups)) {
    if (items.length === 0) continue;
    text += `[${section.toUpperCase()}]\n`;
    for (const item of items) text += `• ${item}\n`;
    text += '\n';
  }

  if (suggested_actions.length > 0) {
    text += `[SUGGESTED ACTIONS]\n`;
    for (const a of suggested_actions) text += `• ${a}\n`;
    text += '\n';
  }

  text += `=== END MEMORY CONTEXT ===\n`;
  text += `Refresh: curl http://127.0.0.1:${process.env.PORT || '4321'}/system-prompt\n`;
  return text;
}

// ============================================================
// REQUEST HANDLERS
// ============================================================

async function handleGetRequest(req, res, url, configuredApiKey = null) {
  const path = url.pathname;

  // ----------------------------------------------------------
  // GET /health — server liveness check for orchestrators
  // ----------------------------------------------------------
  if (path === '/health') {
    // Unauthenticated callers get liveness only. Version, memory count and
    // client count are operational details and require the gateway token
    // (when auth is disabled for tests/local dev, full detail is returned).
    const authHeader = req.headers['authorization'] || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    const authorized = !configuredApiKey || tokenMatches(token, configuredApiKey);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (!authorized) {
      res.end(JSON.stringify({ ok: true, service: SERVICE_ID }));
      return;
    }
    const uptime = Math.floor((Date.now() - SERVER_START_TIME) / 1000);
    let memories = 0;
    try { memories = getActiveMemoryCount(); } catch (e) { logInfo(`[scopekeep-server] Memory count check error: ${e.message}`); }
    res.end(JSON.stringify({
      ok: true,
      service: SERVICE_ID,
      version: SERVER_VERSION,
      uptime_seconds: uptime,
      memories,
      sse_clients: sseClients.size
    }));
    return;
  }

  // ----------------------------------------------------------
  // GET /stats — memory and agent statistics
  // ----------------------------------------------------------
  if (path === '/stats') {
    try {
      const namespaces = getNamespaceContentStats(); // exact chars + tokens per namespace
      const content = getContentStats();           // exact global char/token totals
      const agents = getAllAgentStats();
      const uptime = Math.floor((Date.now() - SERVER_START_TIME) / 1000);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ uptime_seconds: uptime, namespaces, content, agents }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // ----------------------------------------------------------
  // GET /compliance/export — cryptographic audit log export
  //
  // Query params:
  //   start  — ISO timestamp or Unix epoch (default: beginning of time)
  //   end    — ISO timestamp or Unix epoch (default: current time)
  //   format — 'json' (default) | 'markdown'
  // ----------------------------------------------------------
  if (path === '/compliance/export') {
    try {
      const startParam = url.searchParams.get('start');
      const endParam = url.searchParams.get('end');
      const format = url.searchParams.get('format') || 'json';

      // Parse start and end
      let startDate = '0000-01-01T00:00:00.000Z';
      let endDate = new Date().toISOString();

      if (startParam) {
        if (!isNaN(startParam)) {
          startDate = new Date(parseInt(startParam, 10)).toISOString();
        } else {
          startDate = new Date(startParam).toISOString();
        }
      }
      if (endParam) {
        if (!isNaN(endParam)) {
          endDate = new Date(parseInt(endParam, 10)).toISOString();
        } else {
          endDate = new Date(endParam).toISOString();
        }
      }

      const attestations = getAttestationsByDateRange(startDate, endDate);
      const agents = getAllAgentStats();
      const summary = {
        exported_at: new Date().toISOString(),
        start_date: startDate,
        end_date: endDate,
        total_attestations: attestations.length,
        system_integrity: attestations.length === 0
          ? 'NO_RECORDS'
          : (verifyChainIntegrity(attestations[attestations.length - 1].attestation_id).valid ? 'VERIFIED' : 'FAILED')
      };

      if (format === 'markdown') {
        let md = `# ScopeKeep Cryptographic Evidence Export\n\n`;
        md += `Exported at: \`${summary.exported_at}\`  \n`;
        md += `Period: \`${summary.start_date}\` to \`${summary.end_date}\`  \n`;
        md += `Total audit records: **${summary.total_attestations}**  \n`;
        md += `System cryptographic status: **${summary.system_integrity}**  \n\n`;

        md += `## Agent Trust Reputation Ledger\n\n`;
        md += `| Agent ID | Created | Confirmed | Contradicted | Trust Score |\n`;
        md += `|---|---|---|---|---|\n`;
        for (const a of agents) {
          md += `| \`${a.agent_id}\` | ${a.memories_created} | ${a.memories_confirmed} | ${a.memories_contradicted} | **${parseFloat(a.reputation_score).toFixed(2)}** |\n`;
        }
        md += `\n`;

        md += `## Attestation Audit Trail\n\n`;
        if (attestations.length === 0) {
          md += `*No attestations found in the specified range.*\n`;
        } else {
          for (const att of attestations) {
            md += `### Attestation \`${att.attestation_id}\`\n`;
            md += `- **Timestamp:** \`${att.timestamp}\`\n`;
            md += `- **Agent namespace:** \`${att.agent_id || 'shared'}\`\n`;
            md += `- **Query:** *"${att.query}"*\n`;
            md += `- **Previous Attestation Hash:** \`${att.previous_hash || 'GENESIS'}\`\n`;
            md += `- **Current Signature Hash:** \`${att.hash}\`\n`;
            md += `- **Signature:** \`${att.signature.substring(0, 32)}...\`\n`;

            let retrieved = [];
            try {
              retrieved = JSON.parse(att.memories_retrieved);
            } catch (err) {
              logInfo(`[scopekeep-server] Health metrics check failed: ${err.message}`);
            }

            if (retrieved.length > 0) {
              md += `- **Memories retrieved:**\n`;
              for (const m of retrieved) {
                md += `  - ID: \`${m.id}\`, Hash: \`${m.content_hash}\`, Score: \`${m.score}\`\n`;
              }
            } else {
              md += `- **Memories retrieved:** None\n`;
            }
            md += `\n---\n`;
          }
        }
        res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
        res.end(md);
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          summary,
          agent_stats: agents,
          attestations: attestations.map(att => ({
            ...att,
            memories_retrieved: (() => {
              try { return JSON.parse(att.memories_retrieved); } catch (_) { return []; }
            })()
          }))
        }, null, 2));
      }
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // ----------------------------------------------------------
  // GET /system-prompt — formatted memory context for IDE injection
  //
  // Query params:
  //   query      — search query (default: broad project context)
  //   max_tokens — token budget (default: 1500)
  //   agent_id   — restrict to this agent's namespace
  //   format     — 'text' (default) | 'markdown' | 'json'
  // ----------------------------------------------------------
  if (path === '/system-prompt') {
    try {
      const query = url.searchParams.get('query') ||
        'project conventions architecture preferences rules stack decisions';
      const maxTokens = Math.max(100, parseInt(url.searchParams.get('max_tokens') || '1500', 10));
      const agentId = url.searchParams.get('agent_id') || null;
      const format = url.searchParams.get('format') || 'text';

      const contextData = await getOptimizedContext(
        query, maxTokens, agentId, null, agentId || null, null
      );

      const output = formatSystemPrompt(contextData, format, agentId);

      const contentTypeMap = {
        json: 'application/json',
        markdown: 'text/markdown; charset=utf-8',
        text: 'text/plain; charset=utf-8'
      };
      res.writeHead(200, {
        'Content-Type': contentTypeMap[format] || 'text/plain; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      res.end(output);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // ----------------------------------------------------------
  // GET /events — Server-Sent Events stream of memory changes
  //
  // Clients subscribe once and receive real-time push notifications
  // for memory_added, memory_deleted, memories_consolidated events.
  //
  // Example (Python):
  //   import sseclient, requests
  //   for event in sseclient.SSEClient('http://127.0.0.1:4321/events'):
  //       print(event.event, event.data)
  //
  // Example (Node.js):
  //   const es = new EventSource('http://127.0.0.1:4321/events');
  //   es.addEventListener('memory_added', e => console.log(JSON.parse(e.data)));
  // ----------------------------------------------------------
  if (path === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'  // Prevents nginx from buffering SSE
    });

    // Send initial connected event
    res.write(`event: connected\ndata: ${JSON.stringify({
      ok: true,
      timestamp: new Date().toISOString(),
      server_version: SERVER_VERSION
    })}\n\n`);

    sseClients.add(res);

    // Heartbeat every 15s to keep connection alive through proxies
    const heartbeat = setInterval(() => {
      try { res.write(': heartbeat\n\n'); } catch (_) { clearInterval(heartbeat); }
    }, 15000);

    const onAdded = (data) => {
      try { res.write(`event: memory_added\ndata: ${JSON.stringify(data)}\n\n`); } catch (err) { sseClients.delete(res); }
    };
    const onDeleted = (data) => {
      try { res.write(`event: memory_deleted\ndata: ${JSON.stringify(data)}\n\n`); } catch (err) { sseClients.delete(res); }
    };
    const onUpdated = (data) => {
      try { res.write(`event: memory_updated\ndata: ${JSON.stringify(data)}\n\n`); } catch (err) { sseClients.delete(res); }
    };
    const onRetrieved = (data) => {
      try { res.write(`event: memory_retrieved\ndata: ${JSON.stringify(data)}\n\n`); } catch (err) { sseClients.delete(res); }
    };
    const onConsolidated = (data) => {
      try { res.write(`event: memories_consolidated\ndata: ${JSON.stringify(data)}\n\n`); } catch (err) { sseClients.delete(res); }
    };

    memoryEventBus.on('memory_added', onAdded);
    memoryEventBus.on('memory_deleted', onDeleted);
    memoryEventBus.on('memory_updated', onUpdated);
    memoryEventBus.on('memory_retrieved', onRetrieved);
    memoryEventBus.on('memories_consolidated', onConsolidated);

    req.on('close', () => {
      clearInterval(heartbeat);
      memoryEventBus.off('memory_added', onAdded);
      memoryEventBus.off('memory_deleted', onDeleted);
      memoryEventBus.off('memory_updated', onUpdated);
      memoryEventBus.off('memory_retrieved', onRetrieved);
      memoryEventBus.off('memories_consolidated', onConsolidated);
      sseClients.delete(res);
      console.error(`[scopekeep-sse] Client disconnected. Active: ${sseClients.size}`);
    });

    console.error(`[scopekeep-sse] Client connected. Active: ${sseClients.size}`);
    return; // Keep connection alive — do NOT end response
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not Found' }));
}

async function handlePostRequest(req, res, payload) {
  const path = new URL(req.url, 'http://127.0.0.1').pathname;

  // ----------------------------------------------------------
  // POST /remember — quick one-liner memory save
  //
  // The user explicitly wants to save something. No extraction,
  // no filtering, no pattern matching. Just store it.
  //
  // Body: { content: string, importance?: number, namespace?: string }
  //   OR: plain text body (e.g. from curl --data "don't forget X")
  //
  // Example:
  //   curl -X POST http://127.0.0.1:4321/remember \
  //        -H 'Content-Type: text/plain' \
  //        --data 'SSL cert expires March 15'
  // ----------------------------------------------------------
  if (path === '/remember') {
    // Support both plain text and JSON bodies
    let content, importance, namespace;
    if (typeof payload === 'string') {
      content = payload.trim();
      importance = 1.0;
      namespace = 'shared';
    } else {
      content = payload.content || payload.text || payload.note || payload.message;
      importance = payload.importance || 1.0;
      namespace = payload.namespace || 'shared';
    }

    if (!content) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'No content provided. Pass plain text or { content: "..." }' }));
      return;
    }

    // Prefix with Note: if not already categorized
    const normalizedContent = /^(?:Note|Reminder|Rule|Decision|Preference|Stack|Architecture|Config|Warning|FYI):/i.test(content.trim())
      ? content.trim()
      : `Note: ${content.trim()}`;

    const result = await addMemoryInternal({
      content: normalizedContent,
      importance,
      agent_id: typeof payload === 'object' ? payload.agent_id || null : null,
      session_id: typeof payload === 'object' ? payload.session_id || null : null,
      shared: typeof payload === 'object' ? payload.shared !== false : true
    });

    if (!result.error) {
      memoryEventBus.emit('memory_added', {
        id: result.id,
        content: normalizedContent,
        namespace: result.namespace || namespace,
        source: 'user-explicit'
      });
    }

    res.writeHead(result.error ? 400 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
    return;
  }

  // ----------------------------------------------------------
  // POST /search
  // ----------------------------------------------------------
  if (path === '/search') {
    const { query, limit = 5, agent_id, session_id } = payload;
    if (!query) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing required field: query' }));
      return;
    }
    const results = await searchHybrid(query, limit, agent_id, session_id, agent_id || null);
    if (results && results.length > 0) {
      memoryEventBus.emit('memory_retrieved', {
        tool: 'http/search',
        query,
        count: results.length,
        agent_id: agent_id || 'http',
        namespace: agent_id || 'shared',
        memory_ids: results.map(r => r.id)
      });
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, results }));
    return;
  }

  // ----------------------------------------------------------
  // POST /add
  // ----------------------------------------------------------
  if (path === '/add') {
    const { content, importance = 1.0, agent_id, session_id, shared = true } = payload;
    if (!content) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing required field: content' }));
      return;
    }
    const result = await addMemoryInternal({ content, importance, agent_id, session_id, shared });
    if (result.error) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      // Broadcast to SSE subscribers
      memoryEventBus.emit('memory_added', {
        id: result.id,
        content,
        namespace: result.namespace,
        source: agent_id || 'http'
      });
    }
    res.end(JSON.stringify(result));
    return;
  }

  // ----------------------------------------------------------
  // POST /context
  // ----------------------------------------------------------
  if (path === '/context') {
    const { query, max_tokens = 2000, agent_id, session_id, intent } = payload;
    if (!query) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing required field: query' }));
      return;
    }
    const context = await getOptimizedContext(query, max_tokens, agent_id, session_id, agent_id || null, intent);
    const retrievedCount = context?.memories?.length ?? 0;
    if (retrievedCount > 0) {
      memoryEventBus.emit('memory_retrieved', {
        tool: 'http/context',
        query,
        count: retrievedCount,
        agent_id: agent_id || 'http',
        namespace: agent_id || 'shared',
        token_budget: max_tokens,
        memory_ids: context.memories.map(m => m.id)
      });
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(context));
    return;
  }

  // ----------------------------------------------------------
  // POST /tool — generic MCP tool invocation
  // ----------------------------------------------------------
  if (path === '/tool') {
    if (!isEnvEnabled('SCOPEKEEP_ENABLE_GENERIC_TOOL')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Generic tool execution is disabled. Use an explicit endpoint or MCP transport.' }));
      return;
    }
    const { name, arguments: args } = payload;
    if (!name) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing required field: name' }));
      return;
    }
    let result;
    try {
      result = await executeToolInternal(name, args || {});
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
    return;
  }

  // ----------------------------------------------------------
  // POST /verify — chain integrity check
  // ----------------------------------------------------------
  if (path === '/verify') {
    const attestationId = payload?.attestation_id;
    const result = verifyChainIntegrity(attestationId);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
    return;
  }

  // ----------------------------------------------------------
  // POST /batch/add — store multiple memories in one round trip
  //
  // Body: { memories: [{ content, importance?, agent_id?, shared? }, ...] }
  // Returns: { success, results: [...], stored, skipped, errors }
  //
  // Designed for:
  //   - Swarm agents ingesting session summaries in bulk
  //   - Migration tools
  //   - CI pipelines storing build/test results
  // ----------------------------------------------------------
  if (path === '/batch/add') {
    const { memories } = payload;
    if (!Array.isArray(memories) || memories.length === 0) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'memories must be a non-empty array' }));
      return;
    }

    // Hard cap: prevent abuse
    if (memories.length > 200) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Batch size exceeds maximum of 200' }));
      return;
    }

    const results = [];
    let stored = 0;
    let skipped = 0;
    let errors = 0;

    for (const mem of memories) {
      const { content, importance = 1.0, agent_id, session_id, shared = true } = mem;
      if (!content) {
        results.push({ error: 'Missing content', input: mem });
        errors++;
        continue;
      }
      try {
        const result = await addMemoryInternal({ content, importance, agent_id, session_id, shared });
        results.push(result);
        if (result.error) {
          errors++;
        } else if (result.message && result.message.includes('already exists')) {
          skipped++;
        } else {
          stored++;
          memoryEventBus.emit('memory_added', {
            id: result.id,
            content,
            namespace: result.namespace,
            source: agent_id || 'batch'
          });
        }
      } catch (err) {
        results.push({ error: err.message, input: mem });
        errors++;
      }
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, results, stored, skipped, errors }));
    return;
  }

  // ----------------------------------------------------------
  // POST /batch/search — run multiple queries in one round trip
  //
  // Body: { queries: string[] | Array<{query, limit?, agent_id?}>, limit?: number }
  // Returns: { results: { "<query>": [...memories] } }
  //
  // Designed for:
  //   - Swarm agents loading context for multiple topics at once
  //   - Parallel memory retrieval without sequential round trips
  // ----------------------------------------------------------
  if (path === '/batch/search') {
    const { queries, limit = 5 } = payload;
    if (!Array.isArray(queries) || queries.length === 0) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'queries must be a non-empty array' }));
      return;
    }

    if (queries.length > 50) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Batch query size exceeds maximum of 50' }));
      return;
    }

    // Run all searches in parallel for speed
    const searchPromises = queries.map(async (q) => {
      if (typeof q === 'string') {
        return { key: q, results: await searchHybrid(q, limit, null, null, null) };
      } else if (q && typeof q === 'object' && q.query) {
        return {
          key: q.query,
          results: await searchHybrid(q.query, q.limit || limit, q.agent_id || null, null, q.agent_id || null)
        };
      }
      return { key: String(q), results: [] };
    });

    const settled = await Promise.allSettled(searchPromises);
    const results = {};
    for (const s of settled) {
      if (s.status === 'fulfilled') {
        results[s.value.key] = s.value.results;
      }
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, results }));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Endpoint Not Found' }));
}

// ============================================================
// MAIN SERVER STARTUP
// ============================================================

export async function startServer() {
  const toolsetMode = resolveToolsetMode();

  // Fail fast before connecting stdio if the native SQLite addon cannot load
  // under this Node.js ABI, so we never advertise tools that crash on every call (#82).
  verifyDatabaseStartup();
  // #93: vec0->blob migration discards embeddings; backfill missing vectors before advertising tools
  try {
    const { getMemoriesMissingVectors, insertVector } = await import('./database.js');
    const { generateEmbedding } = await import('./embeddings.js');
    const missing = getMemoriesMissingVectors();
    for (const m of missing) insertVector(m.id, await generateEmbedding(m.content));
    if (missing.length) logInfo(`[scopekeep] Backfilled ${missing.length} missing vector embeddings after migration.`);
  } catch (e) { console.error(`[scopekeep] Vector backfill error: ${e.message}`); }

  // --- Create MCP server ---
  const server = new McpServer(
    { name: 'scopekeep', version: SERVER_VERSION },
    // Sent in the MCP initialize result; clients inject it into the model context
    // so the model recalls and saves memory proactively without explicit prompts.
    { instructions: getServerInstructions(toolsetMode) }
  );

  // --- Register tools (full: 23 direct, compact: 5 core + 1 advanced router) ---
  const registeredCount = registerTools(server, { mode: toolsetMode });
  logInfo(`[scopekeep] ${registeredCount} tools registered (${toolsetMode} mode) ✓`);

  // --- Connect via stdio IMMEDIATELY so MCP handshake completes instantly (<10ms) ---
  const transport = new StdioServerTransport();
  await server.connect(transport);

  logInfo('[scopekeep] MCP server running on stdio ✓');
  logInfo('[scopekeep] Ready to receive tool calls');

  // Interactive Terminal Banner (only shown when run directly by a user in terminal)
  if (process.stderr.isTTY || process.stdout.isTTY) {
    console.error(`\n[OK] ScopeKeep MCP Server is active and listening (stdio mode)`);
    console.error(`[OK] Workspace Project: ${getEnv('SCOPEKEEP_PROJECT', 'shared')}`);
    console.error(`[OK] Local HTTP Gateway: http://127.0.0.1:${process.env.PORT || '4321'}`);
    console.error(`[OK] Process ID: ${process.pid} | Press Ctrl+C to stop.\n`);
  }

  // Defer background services & HTTP server so stdio handshake is never blocked
  let httpServer = null;
  let decayTimer = null;
  let consolidationTimer = null;
  let sseHealthCheck = null;
  let ownsGateway = false;

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    logInfo('[scopekeep] Shutting down...');
    if (decayTimer) clearInterval(decayTimer);
    if (consolidationTimer) clearInterval(consolidationTimer);
    if (sseHealthCheck) clearInterval(sseHealthCheck);
    stopWatcher();
    cleanupWatchers();

    for (const client of sseClients) {
      try {
        client.write(`event: server_shutdown\ndata: ${JSON.stringify({ message: 'Server shutting down' })}\n\n`);
        client.end();
      } catch (err) {
        logInfo(`[scopekeep-server] Batch processing item error: ${err.message}`);
      }
    }
    sseClients.clear();

    try { transport.close?.(); } catch (_) { }
    if (httpServer) {
      try { httpServer.closeAllConnections?.(); } catch (_) { }
      httpServer.close();
    }
    closeDatabase();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  setTimeout(async () => {
    const gatewayEnabled = isEnvEnabled('SCOPEKEEP_HTTP_ENABLED') || process.env.NODE_ENV === 'test';
    if (!gatewayEnabled) {
      logInfo('[scopekeep] HTTP Gateway disabled. Set SCOPEKEEP_HTTP_ENABLED=1 to enable it.');
      return;
    }
    // Re-indexing is an explicit maintenance operation, never an automatic side effect.
    if (isEnvEnabled('SCOPEKEEP_REINDEX_ON_START')) try {
      const { getMemoriesMissingVectors, insertVector } = await import('./database.js');
      const { generateEmbedding } = await import('./embeddings.js');
      const missing = getMemoriesMissingVectors();
      if (missing.length > 0) {
        logInfo(`[scopekeep] Found ${missing.length} memories missing vector embeddings. Rebuilding index...`);
        for (const m of missing) {
          try {
            const embedding = await generateEmbedding(m.content);
            insertVector(m.id, embedding);
          } catch (err) {
            console.error(`[scopekeep] Failed to generate embedding for memory #${m.id}: ${err.message}`);
          }
        }
        logInfo(`[scopekeep] Rebuilt vector embeddings for ${missing.length} memories.`);
      }
    } catch (err) {
      console.error(`[scopekeep] Error during vector re-indexing: ${err.message}`);
    }

    // --- Gateway configuration ---
    const httpPort = parseInt(process.env.PORT || '4321', 10);
    const httpHost = getEnv('SCOPEKEEP_HOST', '127.0.0.1');
    const authDisabledForTests = process.env.NODE_ENV === 'test' && getEnv('SCOPEKEEP_HTTP_AUTH') !== 'enabled';
    const explicitApiKey = getEnv('SCOPEKEEP_API_KEY', null);
    const configuredApiKey = authDisabledForTests ? null : getGatewayToken(explicitApiKey);
    const allowedOrigins = getAllowedOrigins();
    const maxBodyBytes = Math.max(1024, Number(getEnv('SCOPEKEEP_MAX_BODY_BYTES')) || DEFAULT_MAX_BODY_BYTES);

    if (configuredApiKey) {
      logInfo(`[scopekeep] API key auth enabled — endpoints require Authorization: Bearer <key>`);
    }
    if (httpHost !== '127.0.0.1') {
      logInfo(`[scopekeep] ⚠️  Gateway bound to ${httpHost} — ensure SCOPEKEEP_API_KEY is set for security`);
    }

    if (httpHost !== '127.0.0.1' && httpHost !== '::1' && !explicitApiKey) {
      console.error('[scopekeep] Refusing non-loopback binding without an explicit SCOPEKEEP_API_KEY.');
      return;
    }

    // --- Start local HTTP Gateway ---
    httpServer = http.createServer((req, res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');

      const requestOrigin = req.headers.origin;
      if (requestOrigin) {
        if (!allowedOrigins.has(requestOrigin)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Origin is not allowed.' }));
          return;
        }
        res.setHeader('Access-Control-Allow-Origin', requestOrigin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      }

      if (req.method === 'OPTIONS') {
        res.writeHead(requestOrigin ? 204 : 403);
        res.end();
        return;
      }

      if (configuredApiKey) {
        const urlPath = new URL(req.url || '/', 'http://127.0.0.1').pathname;
        if (urlPath !== '/health') {
          const authHeader = req.headers['authorization'] || '';
          const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
          if (!tokenMatches(token, configuredApiKey)) {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              error: 'Unauthorized. Set header: Authorization: Bearer <SCOPEKEEP_API_KEY>'
            }));
            return;
          }
        }
      }

      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const path = url.pathname;

      if (req.method === 'GET') {
        handleGetRequest(req, res, url, configuredApiKey);
        return;
      }

      if (req.method === 'POST') {
        let body = '';
        let bodyTooLarge = false;
        req.on('data', chunk => {
          if (bodyTooLarge) return;
          body += chunk;
          if (Buffer.byteLength(body) > maxBodyBytes) {
            bodyTooLarge = true;
            res.writeHead(413, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: `Payload too large. Max ${maxBodyBytes} bytes.` }));
            req.destroy();
          }
        });
        req.on('end', () => {
          if (bodyTooLarge) return;
          try {
            const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
            const payload = contentType === 'text/plain' ? body : (body ? JSON.parse(body) : {});
            handlePostRequest(req, res, payload).catch(err => {
              try {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: err.message }));
              } catch (_) { }
            });
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: `Invalid JSON payload: ${err.message}` }));
          }
        });
        return;
      }

      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
    });

    httpServer.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        ownsGateway = false;
        httpServer = null;
        logInfo(`[scopekeep] HTTP Gateway port ${httpPort} is already owned. This process remains a thin stdio adapter.`);
      } else {
        console.error('[scopekeep] HTTP Gateway error:', err.message);
      }
    });

    httpServer.listen(httpPort, httpHost, () => {
      ownsGateway = true;
      if (isEnvEnabled('SCOPEKEEP_CAPTURE_ENABLED')) startWatcher();
      logInfo(`[scopekeep] HTTP Gateway listening on http://${httpHost}:${httpPort} ✓`);
    });

    decayTimer = setInterval(() => {
      if (ownsGateway) applyTemporalDecay();
    }, 3600000);

    consolidationTimer = setInterval(async () => {
      if (!ownsGateway || !isEnvEnabled('SCOPEKEEP_AUTO_CONSOLIDATE')) return;
      logInfo('[scopekeep] Running scheduled daily memory consolidation sweep...');
      try {
        const report = await consolidateMemories(getEnv('SCOPEKEEP_PROJECT', 'shared'));
        logInfo(`[scopekeep] Consolidation sweep: consolidated ${report.consolidated_groups} duplicate groups.`);
        if (report.consolidated_groups > 0) {
          memoryEventBus.emit('memories_consolidated', {
            consolidated_groups: report.consolidated_groups,
            details: report.details
          });
        }
      } catch (err) {
        console.error('[scopekeep] Daily consolidation sweep failed:', err.message);
      }
    }, 86400000);

    sseHealthCheck = setInterval(() => {
      if (!ownsGateway) return;
      for (const client of sseClients) {
        try {
          client.write(': health-check\n\n');
        } catch (_) {
          try { client.end(); } catch (err) { /* SSE client disconnected */ }
          sseClients.delete(client);
        }
      }
    }, 30000);
  }, 50);
}

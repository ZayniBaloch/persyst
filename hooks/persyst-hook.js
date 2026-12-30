#!/usr/bin/env node

/**
 * persyst-hook.js — Claude Code Hook for ScopeKeep Memory (PAMP-Enhanced)
 * 
 * Automatically injects relevant memories into Claude Code's context
 * on SessionStart (including post-compaction re-injection when source === "compact")
 * and UserPromptSubmit events, and queues conversation turns for async
 * background extraction on Stop events.
 * 
 * Compaction survival:
 *   - Claude Code's PostCompact hook cannot deliver additionalContext to Claude.
 *   - Instead, Claude Code fires SessionStart with source: "compact" after
 *     auto or manual compaction, which supports hookSpecificOutput.additionalContext.
 *   - PostCompact is handled as a harmless side-effect-only no-op ({}) so older
 *     installations never throw or cause duplicate injection.
 * 
 * PAMP Integration (ScopeKeep Auto-Memory Pipeline):
 *   - Tier 1: Agent-explicit add_memory calls (existing, unchanged)
 *   - Tier 2: Heuristic regex extraction on UserPromptSubmit (sync, zero-cost)
 *   - Tier 3: Async LLM extraction via background worker (spawned on Stop)
 * 
 * How it works:
 *   1. Claude Code sends a JSON payload on stdin with hook_event_name, session_id, etc.
 *   2. This script connects to the ScopeKeep MCP server via StdioClientTransport.
 *   3. It calls get_optimized_context or search_memories to retrieve relevant memories.
 *   4. It returns a JSON response on stdout with additionalContext for Claude Code to inject.
 *   5. On Stop: queues the conversation text for background LLM extraction.
 * 
 * Installation:
 *   npx -y @zainbaluch/scopekeep@3.0.0-alpha.4 setup
 * 
 * Manual registration in ~/.claude/settings.json:
 *   { "hooks": { "SessionStart": [...], "UserPromptSubmit": [...], "Stop": [...] } }
 */

import { fileURLToPath } from 'url';
import { dirname, resolve, join, win32 as win32Path, posix as posixPath } from 'path';
import { spawn, spawnSync } from 'child_process';
import { writeFileSync, readdirSync, mkdirSync, existsSync, readFileSync, realpathSync } from 'fs';
import { homedir } from 'os';
import http from 'http';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ============================================================
// CONFIGURATIONS
// ============================================================

// Minimum prompt length to trigger memory search (skip "y", "ok", "/run", etc.)
const MIN_PROMPT_LENGTH = 15;

// Maximum time to wait for ScopeKeep MCP connection (ms)
const CONNECTION_TIMEOUT = 8000;

// Hard timeout for the entire hook execution (ms)
// Claude Code will kill the hook if it exceeds this
const MAX_HOOK_LATENCY_MS = 500;

// Maximum active queue jobs before skipping worker spawn
const MAX_QUEUE_JOBS = 20;

// Queue directory for background extraction jobs (matches bin/extract-worker.js)
const SCOPEKEEP_DIR = process.env.SCOPEKEEP_DIR || process.env.PERSYST_DIR || join(homedir(), '.scopekeep');
const QUEUE_DIR = join(SCOPEKEEP_DIR, 'queue');

function readGatewayToken() {
  const envToken = process.env.SCOPEKEEP_API_KEY || process.env.PERSYST_API_KEY;
  if (envToken) return envToken;
  const candidates = [
    process.env.SCOPEKEEP_TOKEN_FILE,
    process.env.PERSYST_TOKEN_FILE,
    join(SCOPEKEEP_DIR, 'gateway-token'),
    join(homedir(), '.persyst', 'gateway-token')
  ].filter(Boolean);

  for (const tokenPath of candidates) {
    try {
      if (existsSync(tokenPath)) {
        const value = readFileSync(tokenPath, 'utf8').trim();
        if (value) return value;
      }
    } catch (_) {}
  }
  return null;
}

// ============================================================
// STDIN READER
// ============================================================

/**
 * Read the full JSON payload from stdin.
 * Claude Code sends the hook context as a single JSON object.
 */
function readStdin(timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    let data = '';
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      finish(resolve, {});
    }, timeoutMs);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', chunk => { data += chunk; });
    process.stdin.on('end', () => {
      const trimmed = String(data || '').trim();
      if (!trimmed) {
        finish(resolve, {});
        return;
      }
      try {
        finish(resolve, JSON.parse(trimmed));
      } catch (e) {
        finish(reject, new Error(`Failed to parse stdin JSON: ${e.message}`));
      }
    });
    process.stdin.on('error', (err) => finish(reject, err));
  });
}

// ============================================================
// MCP CLIENT CONNECTION
// ============================================================

let isHttpAvailable = process.env.SCOPEKEEP_HOOK_DISABLE_HTTP !== '1';
let stdioClient = null;
let activeWorkspaceCwd = null;

async function getStdioClient(cwd = activeWorkspaceCwd) {
  if (stdioClient) return stdioClient;
  stdioClient = await connectToScopeKeep(cwd);
  return stdioClient;
}

function callToolViaHttp(toolName, args, timeoutMs = 150) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({ name: toolName, arguments: args });
    const token = readGatewayToken();
    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload),
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    };
    const req = http.request({
      hostname: '127.0.0.1',
      port: parseInt(process.env.PORT || '4321', 10),
      path: '/tool',
      method: 'POST',
      headers
    });

    req.setTimeout(timeoutMs, () => {
      req.destroy();
      reject(new Error('HTTP timeout'));
    });

    req.on('response', (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`HTTP status ${res.statusCode}`));
        return;
      }
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(e);
        }
      });
    });

    req.on('error', (err) => {
      reject(err);
    });

    req.write(payload);
    req.end();
  });
}

/**
 * Minimal zero-dependency MCP stdio JSON-RPC 2.0 client.
 * Kept dependency-free so ~/.scopekeep/hooks/persyst-hook.js runs standalone
 * outside the npm package directory without node_modules resolution.
 */
function createStdioMcpClient({ command, args, env, timeoutMs = CONNECTION_TIMEOUT }) {
  const child = spawn(command, args, {
    env,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  });

  let nextId = 0;
  let buffer = '';
  let closed = false;
  let stderrTail = '';
  const pending = new Map();

  const rejectAll = (err) => {
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(err);
    }
    pending.clear();
  };

  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let newlineIdx;
    while ((newlineIdx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newlineIdx).trim();
      buffer = buffer.slice(newlineIdx + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg && msg.id !== undefined && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        } else {
          entry.resolve(msg.result);
        }
      }
    }
  });

  child.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000);
  });

  child.on('error', (err) => {
    closed = true;
    rejectAll(err);
  });

  child.on('exit', (code, signal) => {
    closed = true;
    rejectAll(new Error(`ScopeKeep MCP process exited early (code=${code}, signal=${signal})${stderrTail ? `: ${stderrTail.trim()}` : ''}`));
  });

  function sendRequest(method, params) {
    if (closed || !child.stdin.writable) {
      return Promise.reject(new Error('ScopeKeep MCP stdio connection is closed'));
    }
    const id = ++nextId;
    return new Promise((resolveReq, rejectReq) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        rejectReq(new Error(`ScopeKeep MCP timeout waiting for ${method}`));
      }, timeoutMs);
      pending.set(id, { resolve: resolveReq, reject: rejectReq, timer });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  function sendNotification(method, params) {
    if (!closed && child.stdin.writable) {
      const payload = params !== undefined
        ? { jsonrpc: '2.0', method, params }
        : { jsonrpc: '2.0', method };
      child.stdin.write(`${JSON.stringify(payload)}\n`);
    }
  }

  async function initialize() {
    await sendRequest('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'scopekeep-hook', version: '1.0.0' }
    });
    sendNotification('notifications/initialized');
  }

  async function callTool({ name, arguments: toolArgs }) {
    return sendRequest('tools/call', { name, arguments: toolArgs || {} });
  }

  async function close() {
    if (closed) return;
    closed = true;
    rejectAll(new Error('Client closed'));
    try { child.stdin.end(); } catch (_) {}
    await new Promise((done) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        done();
      };
      child.once('close', finish);
      child.once('exit', finish);
      try { child.kill(); } catch (_) {}
      setTimeout(finish, 300);
    });
  }

  return { initialize, callTool, close };
}

/**
 * Build the child MCP launch for the hook.
 * The hook is an internal non-LLM client and always needs the full tool
 * surface (`ingest_git_commits`, `get_recent_memories`, `get_important_memories`).
 * Never inherit the user's interactive SCOPEKEEP_TOOL_PROFILE / TOOLSET.
 */
function isTransientNpxPath(entryPath) {
  return /[\\/]_npx[\\/]/i.test(String(entryPath || ''));
}

function resolveHookNpxCliPath(nodeExecPath = process.execPath, options = {}) {
  const platform = options.platform || process.platform;
  const exists = options.exists || existsSync;
  const realpath = options.realpath || realpathSync;
  const pathMod = platform === 'win32' ? win32Path : posixPath;
  const binDir = pathMod.dirname(nodeExecPath);
  const candidates = [
    pathMod.resolve(binDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    pathMod.resolve(binDir, '..', 'libexec', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    pathMod.resolve(binDir, 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    pathMod.resolve(binDir, '..', 'node_modules', 'npm', 'bin', 'npx-cli.js')
  ];
  for (const candidate of candidates) {
    if (exists(candidate)) return candidate;
  }
  const siblingNpx = pathMod.join(binDir, 'npx');
  if (exists(siblingNpx)) {
    try {
      const target = realpath(siblingNpx);
      if (/\.(c|m)?js$/i.test(target) && exists(target)) {
        return target;
      }
    } catch (_) {}
  }

  if (!options.skipSystemLookup) {
    try {
      let prefix = '';
      if (typeof options.runNpmPrefix === 'function') {
        prefix = String(options.runNpmPrefix() || '').trim();
      } else {
        const npmBin = platform === 'win32' ? 'npm.cmd' : 'npm';
        const res = spawnSync(npmBin, ['prefix', '-g'], {
          encoding: 'utf8',
          timeout: 3000,
          windowsHide: true,
          shell: platform === 'win32'
        });
        if (res.status === 0 && res.stdout) {
          prefix = res.stdout.trim();
        }
      }
      if (prefix) {
        const prefixCandidates = [
          pathMod.join(prefix, 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'),
          pathMod.join(prefix, 'node_modules', 'npm', 'bin', 'npx-cli.js')
        ];
        for (const candidate of prefixCandidates) {
          if (exists(candidate)) return candidate;
        }
      }
    } catch (_) {}
  }

  return null;
}

function resolveHookAbsoluteNpxPath(nodeExecPath = process.execPath, options = {}) {
  const platform = options.platform || process.platform;
  const exists = options.exists || existsSync;
  const env = options.env || process.env;
  const pathMod = platform === 'win32' ? win32Path : posixPath;
  const binDir = pathMod.dirname(nodeExecPath);
  const names = platform === 'win32' ? ['npx.cmd', 'npx.exe', 'npx'] : ['npx'];
  for (const name of names) {
    const candidate = pathMod.join(binDir, name);
    if (exists(candidate)) return candidate;
  }

  const rawPath = platform === 'win32' ? (env.PATH || env.Path || '') : (env.PATH || '');
  const sep = platform === 'win32' ? ';' : ':';
  for (const dir of String(rawPath).split(sep).map(s => s.trim()).filter(Boolean)) {
    for (const name of names) {
      const candidate = pathMod.join(dir, name);
      if (pathMod.isAbsolute(candidate) && exists(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

export function buildHookChildLaunch(cwd, {
  persystPath: persystPathOverride,
  packageSpec: packageSpecOverride,
  bakedNpxCli: bakedNpxCliOverride,
  env = process.env,
  nodeExecPath = process.execPath,
  platform = process.platform,
  exists = existsSync,
  realpath = realpathSync,
  resolveNpxCli,
  resolveAbsNpx,
  comSpec
} = {}) {
  let persystPath = persystPathOverride ?? '{{PERSYST_INDEX_PATH}}';
  if (String(persystPath).startsWith('{{')) {
    persystPath = resolve(__dirname, '..', 'index.js');
  }

  let packageSpec = packageSpecOverride ?? '{{PERSYST_PACKAGE_SPEC}}';
  if (String(packageSpec).startsWith('{{')) {
    packageSpec = '@zainbaluch/scopekeep@alpha';
  }

  let bakedNpxCli = bakedNpxCliOverride ?? '{{PERSYST_NPX_CLI_PATH}}';
  if (String(bakedNpxCli).startsWith('{{')) {
    bakedNpxCli = '';
  }

  const workspaceRoot = cwd || env.SCOPEKEEP_WORKSPACE_ROOT || env.PERSYST_WORKSPACE_ROOT || process.cwd();
  const childEnv = {
    ...env,
    SCOPEKEEP_WORKSPACE_ROOT: workspaceRoot,
    SCOPEKEEP_TOOL_PROFILE: 'full',
    PERSYST_TOOL_PROFILE: 'full',
    SCOPEKEEP_TOOLSET: 'full',
    PERSYST_TOOLSET: 'full'
  };

  // 1. Prefer local non-transient entrypoint with absolute process.execPath (#117)
  const hasLocalEntry = Boolean(persystPath) && exists(persystPath) && !isTransientNpxPath(persystPath);
  if (hasLocalEntry) {
    return {
      command: nodeExecPath,
      args: [persystPath, '--profile', 'full'],
      env: childEnv,
      hasLocalEntry: true,
      persystPath,
      packageSpec
    };
  }

  // 2. Fallback to absolute process.execPath + absolute npx-cli.js (no --profile so
  //    published alpha.3 stays compatible; full profile is enforced via env vars).
  const npxCli = (bakedNpxCli && exists(bakedNpxCli))
    ? bakedNpxCli
    : (resolveNpxCli
        ? resolveNpxCli(nodeExecPath)
        : resolveHookNpxCliPath(nodeExecPath, { platform, exists, realpath }));
  if (npxCli) {
    return {
      command: nodeExecPath,
      args: [npxCli.replace(/\\/g, '/'), '-y', packageSpec],
      env: childEnv,
      hasLocalEntry: false,
      persystPath,
      packageSpec
    };
  }

  // 3. Fallback to absolute npx binary (wrapping .cmd/.bat via cmd /c on Windows
  //    so direct spawn with shell: false never throws EINVAL, #117).
  const absNpx = resolveAbsNpx
    ? resolveAbsNpx(nodeExecPath)
    : resolveHookAbsoluteNpxPath(nodeExecPath, { platform, exists, env });
  if (absNpx) {
    if (platform === 'win32' && /\.(cmd|bat)$/i.test(absNpx)) {
      const cmdExe = comSpec || (process.platform === 'win32' && process.env.ComSpec) || 'cmd';
      return {
        command: cmdExe,
        args: ['/c', absNpx, '-y', packageSpec],
        env: childEnv,
        hasLocalEntry: false,
        persystPath,
        packageSpec
      };
    }
    return {
      command: absNpx,
      args: ['-y', packageSpec],
      env: childEnv,
      hasLocalEntry: false,
      persystPath,
      packageSpec
    };
  }

  // 4. Nothing resolved: never return bare "npx"/"node" or a ".cmd"/".bat" command.
  return {
    command: null,
    args: [],
    env: childEnv,
    hasLocalEntry: false,
    persystPath,
    packageSpec,
    unresolvedReason: `Could not resolve a local ScopeKeep entrypoint or absolute npx launcher (missing/transient: ${persystPath}).`
  };
}

/**
 * Connect to the ScopeKeep MCP server as a client over stdio JSON-RPC.
 */
async function connectToScopeKeep(cwd) {
  const { command, args, env: childEnv, unresolvedReason } = buildHookChildLaunch(cwd);
  if (!command) {
    if (process.env.SCOPEKEEP_DEBUG === '1' || process.env.PERSYST_DEBUG === '1') {
      process.stderr.write(`[scopekeep-hook] ${unresolvedReason}\n`);
    }
    throw new Error(unresolvedReason || 'No ScopeKeep launcher resolved.');
  }

  const client = createStdioMcpClient({
    command,
    args,
    env: childEnv,
    timeoutMs: CONNECTION_TIMEOUT
  });

  try {
    await client.initialize();
    return client;
  } catch (err) {
    await client.close();
    throw err;
  }
}

/**
 * Call a ScopeKeep MCP tool and parse the JSON result.
 */
async function callTool(client, toolName, args) {
  if (isHttpAvailable) {
    try {
      const httpResult = await callToolViaHttp(toolName, args, 150);
      if (httpResult && httpResult.content && httpResult.content[0] && httpResult.content[0].text) {
        return JSON.parse(httpResult.content[0].text);
      }
    } catch (err) {
      isHttpAvailable = false;
      if (process.env.SCOPEKEEP_DEBUG === '1' || process.env.PERSYST_DEBUG === '1') {
        process.stderr.write(`[scopekeep-hook] HTTP Gateway call failed (${err.message}). Falling back to stdio client.\n`);
      }
    }
  }

  const activeClient = await getStdioClient();
  const result = await activeClient.callTool({ name: toolName, arguments: args });
  if (result.content && result.content[0] && result.content[0].text) {
    return JSON.parse(result.content[0].text);
  }
  return null;
}

// ============================================================
// PAMP: QUEUE MANAGEMENT
// ============================================================

/**
 * Count active job files in the queue directory.
 * Used for worker pool protection — don't spawn if overloaded.
 * @returns {number}
 */
function countQueueJobs() {
  try {
    if (!existsSync(QUEUE_DIR)) return 0;
    return readdirSync(QUEUE_DIR).filter(f => f.endsWith('.json')).length;
  } catch (_) {
    return 0;
  }
}

/**
 * Write a conversation turn to the extraction queue.
 * @param {string} text - The conversation text to extract from
 * @param {Object} meta - Metadata (session_id, agent_id, etc.)
 */
function enqueueJob(text, meta = {}) {
  try {
    mkdirSync(QUEUE_DIR, { recursive: true });

    const jobId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const jobFile = join(QUEUE_DIR, `${jobId}.json`);

    writeFileSync(jobFile, JSON.stringify({
      text,
      session_id: meta.session_id || null,
      agent_id: meta.agent_id || 'claude-code',
      namespace: meta.namespace || 'shared',
      cwd: meta.cwd || null,
      queued_at: new Date().toISOString(),
      _retries: 0
    }, null, 2));

    return jobId;
  } catch (err) {
    // Non-critical — log and continue
    process.stderr.write(`[scopekeep-hook] Queue write failed: ${err.message}\n`);
    return null;
  }
}

/**
 * Spawn the background extraction worker as a detached process.
 * The worker runs independently — hook doesn't wait for it.
 */
function spawnWorker() {
  // Check queue depth first
  const queueDepth = countQueueJobs();
  if (queueDepth > MAX_QUEUE_JOBS) {
    process.stderr.write(`[scopekeep-hook] Queue overloaded (${queueDepth} jobs), skipping worker spawn.\n`);
    return;
  }

  try {
    let workerPath = '{{PERSYST_WORKER_PATH}}';
    if (workerPath.startsWith('{{')) {
      workerPath = resolve(__dirname, '..', 'bin', 'extract-worker.js');
    }

    const child = spawn(process.execPath, [workerPath], {
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
      env: { ...process.env }
    });

    // Unref so the hook can exit without waiting for the worker
    child.unref();
  } catch (err) {
    process.stderr.write(`[scopekeep-hook] Worker spawn failed: ${err.message}\n`);
  }
}

// ============================================================
// EVENT HANDLERS
// ============================================================

/**
 * Handle SessionStart: load project-wide context and ingest git history.
 * When input.source === "compact", re-injects governed context after Claude Code
 * compaction without re-running git commit ingestion.
 */
async function handleSessionStart(input) {
  const cwd = input.cwd || process.cwd();
  activeWorkspaceCwd = cwd;
  const repoName = cwd.replace(/\\/g, '/').split('/').pop();
  const isPostCompaction = input.source === 'compact';

  const contextResult = await callTool(null, 'get_optimized_context', {
    query: `Project ${repoName} architectural decisions, rules, constraints, conventions, user preferences`,
    max_tokens: 2000,
    agent_id: 'claude-code',
    session_id: input.session_id || undefined,
    intent: 'session_context'
  });

  // 2. Ingest recent git commits on fresh session start (skip on post-compaction for speed)
  if (!isPostCompaction) {
    try {
      await callTool(null, 'ingest_git_commits', {
        repo_path: cwd,
        count: 15
      });
    } catch (_) {
      // Not a git repo or git not available — that's fine
    }
  }

  // 3. Only inject context when memories were actually retrieved; banner count matches injected count
  const injectedMemories = Array.isArray(contextResult?.memories) ? contextResult.memories : [];
  const injectedCount = injectedMemories.length;
  if (injectedCount === 0 || !contextResult?.context) {
    return {};
  }

  const memWord = injectedCount === 1 ? 'memory' : 'memories';
  const banner = isPostCompaction
    ? `[ScopeKeep Memory (re-injected after compaction): ${injectedCount} ${memWord} loaded for project "${repoName}"]`
    : `[ScopeKeep Memory: ${injectedCount} ${memWord} loaded for project "${repoName}"]`;
  const additionalContext = `${banner}\n${contextResult.context}`;

  return {
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext
    }
  };
}

/**
 * Handle PostCompact: harmless side-effect-only no-op.
 * Claude Code's PostCompact event cannot inject additionalContext into Claude;
 * compaction re-injection is handled via SessionStart (source === "compact").
 */
function handlePostCompact(input) {
  const sessionLabel = input?.session_id ? ` session=${input.session_id}` : '';
  process.stderr.write(`[scopekeep-hook] PostCompact observed${sessionLabel} (context re-injection is handled by SessionStart source="compact").\n`);
  return {};
}

/**
 * Handle UserPromptSubmit: search for memories relevant to the user's prompt.
 * Also runs Tier 2 heuristic extraction inline (zero-cost).
 */
async function handleUserPromptSubmit(input) {
  activeWorkspaceCwd = input.cwd || process.cwd();
  const prompt = input.prompt || '';

  // Skip trivial prompts (commands, confirmations, short inputs)
  if (prompt.trim().length < MIN_PROMPT_LENGTH) {
    return {};
  }

  // --- Tier 2: Run heuristic extraction inline (sync, zero-cost) ---
  // We don't store results here — we queue them alongside the LLM job.
  // This just detects if there's extractable signal in the prompt.
  let heuristicFacts = [];
  try {
    const { extractHeuristic } = await import('../src/extractor-heuristic.js');
    heuristicFacts = extractHeuristic(prompt);
  } catch (_) {
    // Heuristic module not available — Tier 3 will handle it
  }

  // Queue the prompt for Tier 3 background extraction (non-blocking)
  enqueueJob(prompt, {
    session_id: input.session_id,
    agent_id: 'claude-code',
    cwd: input.cwd
  });

  // --- Memory Retrieval (existing behavior) ---
  // Use search_memories for speed on per-prompt lookups (faster than get_optimized_context)
  const searchResult = await callTool(null, 'search_memories', {
    query: prompt.slice(0, 200), // Truncate very long prompts for search efficiency
    limit: 5,
    agent_id: 'claude-code',
    session_id: input.session_id || undefined
  });

  if (!searchResult || !searchResult.results || searchResult.results.length === 0) {
    return {};
  }

  // Format memories as context
  let contextLines = ['=== PERSYST MEMORY (auto-retrieved) ==='];
  for (const mem of searchResult.results) {
    const staleTag = mem.stale && Array.isArray(mem.stale_paths) && mem.stale_paths.length > 0
      ? `[stale — verify against ${mem.stale_paths.join(', ')}] `
      : '';
    contextLines.push(`• ${staleTag}[Memory #${mem.id}] ${mem.content}`);
  }

  // Add heuristic extraction notice if any facts were detected
  if (heuristicFacts.length > 0) {
    contextLines.push('');
    contextLines.push(`[PAMP: ${heuristicFacts.length} fact signal(s) detected, queued for extraction]`);
  }

  contextLines.push('=== END MEMORY ===');

  return {
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext: contextLines.join('\n')
    }
  };
}

/**
 * Handle Stop: queue the final conversation turn for background extraction
 * and spawn the worker to process the queue.
 */
async function handleStop(input) {
  // The Stop event may include conversation_turns or transcript data
  const transcript = input.transcript || input.conversation || '';

  if (transcript && typeof transcript === 'string' && transcript.length > MIN_PROMPT_LENGTH) {
    enqueueJob(transcript, {
      session_id: input.session_id,
      agent_id: 'claude-code',
      cwd: input.cwd
    });
  }

  // Spawn background worker to process all queued jobs
  spawnWorker();

  return {};
}

// ============================================================
// MAIN ENTRY POINT
// ============================================================

async function main() {
  try {
    const input = await readStdin();
    const eventName = input.hook_event_name;

    // Handle Stop and PostCompact events without MCP connection
    if (eventName === 'Stop') {
      const response = await handleStop(input);
      console.log(JSON.stringify(response));
      return;
    }

    if (eventName === 'PostCompact') {
      const response = handlePostCompact(input);
      console.log(JSON.stringify(response));
      return;
    }

    // Only handle events we care about
    if (eventName !== 'SessionStart' && eventName !== 'UserPromptSubmit') {
      console.log(JSON.stringify({}));
      return;
    }

    const hookStart = Date.now();

    let response;
    if (eventName === 'SessionStart') {
      response = await handleSessionStart(input);
    } else if (eventName === 'UserPromptSubmit') {
      // Apply hard timeout for prompt-time hook execution
      response = await Promise.race([
        handleUserPromptSubmit(input),
        new Promise((resolve) =>
          setTimeout(() => {
            process.stderr.write(`[scopekeep-hook] UserPromptSubmit hit ${MAX_HOOK_LATENCY_MS}ms timeout, returning partial.\n`);
            resolve({});
          }, MAX_HOOK_LATENCY_MS - (Date.now() - hookStart))
        )
      ]);
    } else {
      response = {};
    }

    console.log(JSON.stringify(response));

  } catch (err) {
    // Hooks must NEVER break Claude Code — always fail silently
    console.error(`[scopekeep-hook] Error: ${err.message}`);
    console.log(JSON.stringify({}));
  } finally {
    // Clean up MCP connection
    if (stdioClient) {
      try { await stdioClient.close(); } catch (_) {}
    }
    process.exit(0);
  }
}

function isExecutedDirectly() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(__filename);
  } catch {
    return resolve(process.argv[1]) === __filename;
  }
}

if (isExecutedDirectly()) {
  main();
}

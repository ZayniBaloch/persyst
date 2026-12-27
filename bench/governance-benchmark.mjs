#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanAndSanitize } from '../src/secret-scanner.js';
import { evaluateContradictionPair } from '../src/contradiction-detector.js';
const ROOT = path.resolve(import.meta.dirname, '..');
const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'scopekeep-bench-'));
for (const p of ['client-a', 'client-b', 'home']) fs.mkdirSync(`${BASE}/${p}`, { recursive: true });
function session(project) {
  const proc = spawn('node', [`${ROOT}/index.js`], { cwd: `${BASE}/${project}`, env: { ...process.env, HOME: `${BASE}/home`, SCOPEKEEP_WORKSPACE_ROOT: `${BASE}/${project}`, SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1', NODE_ENV: 'production' }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', id = 0; const pending = new Map();
  proc.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue; try { const m = JSON.parse(line); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } } catch {} } });
  proc.stderr.on('data', () => {});
  const call = (method, params) => new Promise((res, rej) => { const myId = ++id; pending.set(myId, res); proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: myId, method, params }) + '\n'); setTimeout(() => rej(new Error('timeout ' + method)), 60000); });
  return { proc, call };
}
async function tool(project, name, args) {
  const s = session(project);
  await s.call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'bench', version: '1.0' } });
  s.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const t0 = performance.now();
  const r = await s.call('tools/call', { name, arguments: args });
  const ms = performance.now() - t0; s.proc.kill();
  const text = r.result?.content?.map(c => c.text).join('\n') ?? '';
  return { text, ms };
}
const N = 20;
for (let i = 0; i < N; i++) {
  await tool('client-a', 'add_memory', { content: `Client A decision ${i}: use alphatoken${i} for payments via Stripe`, importance: 1 });
  await tool('client-b', 'add_memory', { content: `Client B decision ${i}: use betatoken${i} for payments via PayPal`, importance: 1 });
}
let leaks = 0; const latencies = [];
for (let i = 0; i < N; i++) {
  const r = await tool('client-b', 'search_memories', { query: `alphatoken${i} payments Stripe`, limit: 5 });
  if (r.text.includes(`alphatoken${i}`) || r.text.includes('Client A')) leaks++;
  const own = await tool('client-a', 'search_memories', { query: `alphatoken${i} payments`, limit: 5 });
  latencies.push(own.ms);
}
latencies.sort((a, b) => a - b);
const p50 = latencies[Math.floor(latencies.length / 2)];
const secrets = ['key is sk-FAKEFAKEFAKEFAKEFAKEFAKE1234','aws AKIAFAKEFAKEFAKEFAKE here','token ghp_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE12','password=FakePassword123! in config','postgres://user:FakePass123@localhost/db','Bearer FAKEFAKEFAKEFAKEFAKEFAKE','api_key: "FAKEFAKEFAKEFAKEFAKE"','-----BEGIN PRIVATE KEY----- FAKE','slack xoxb-0000000000-FAKEFAKEFAKE','jwt eyJFAKEFAKE.eyJFAKEFAKE.FAKEFAKEFAKE'];
let redacted = 0;
for (const s of secrets) { const out = scanAndSanitize(s); const text = out.sanitizedText || ""; if (/redact/i.test(text) || !text.includes("FAKE")) redacted++; }
const pairs = [['We use Vue for the frontend','We migrated the frontend to React, Vue is removed'],['Database is Postgres 14','Database upgraded to Postgres 16, 14 is gone'],['Deploy on Fridays','Never deploy on Fridays anymore'],['Use REST for the API','API switched to GraphQL, REST deprecated'],['Auth via sessions','Auth moved to JWT, sessions removed']];
let contradictions = 0;
for (const [a, b] of pairs) { const r = evaluateContradictionPair(a, b, 0.9); if (r && (r.contradicts || r.is_contradiction || r.contradiction || r.score > 0.5 || r.detected)) contradictions++; }
const results = { date: new Date().toISOString(), leakage: { cross_queries: N, leaks, rate: leaks / N }, secret_redaction: { tested: secrets.length, redacted, rate: redacted / secrets.length }, contradiction_detection: { tested: pairs.length, detected: contradictions, rate: contradictions / pairs.length }, search_latency_ms: { p50: Math.round(p50), samples: latencies.length, note: 'includes MCP process spawn per call' } };
console.log(JSON.stringify(results, null, 2));
fs.writeFileSync(path.join(ROOT, 'bench', 'governance-results.json'), JSON.stringify(results, null, 2) + '\n');
fs.rmSync(BASE, { recursive: true, force: true });

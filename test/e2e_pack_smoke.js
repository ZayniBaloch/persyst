#!/usr/bin/env node
/**
 * End-to-end smoke test against a packed tarball installed with npx.
 * Used by CI on every OS/Node combination.
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const NPX = isWin ? 'npx.cmd' : 'npx';
const NPM = isWin ? 'npm.cmd' : 'npm';

export function quoteWinArg(value) {
  const text = String(value);
  if (text.length > 0 && !/[\s"&<>|^]/.test(text)) return text;
  return `"${text.replace(/"/g, '\\"')}"`;
}

function spawnCommand(command, args, options = {}) {
  if (isWin) {
    return spawnSync([command, ...args].map(quoteWinArg).join(' '), {
      encoding: 'utf8',
      timeout: options.timeout ?? 120000,
      cwd: options.cwd,
      env: options.env,
      shell: true,
      windowsHide: true
    });
  }
  return spawnSync(command, args, {
    encoding: 'utf8',
    timeout: options.timeout ?? 120000,
    cwd: options.cwd,
    env: options.env,
    shell: false,
    windowsHide: true
  });
}

function run(command, args, options = {}) {
  const result = spawnCommand(command, args, options);
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed (${result.status}): ${result.stderr || result.stdout}`);
  }
  return result;
}

function forceKill(child) {
  if (!child?.pid) return;
  if (isWin) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
      windowsHide: true,
      stdio: 'ignore'
    });
    return;
  }
  try { child.kill('SIGKILL'); } catch (_) {}
}

function waitForExit(child, timeoutMs = 3000) {
  return new Promise(resolve => {
    if (!child || child.exitCode !== null || child.signalCode) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      forceKill(child);
      resolve();
    }, timeoutMs);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

export function removeTree(path) {
  rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

function startMcp(cwd, env, extraArgs = []) {
  const args = ['--no-install', 'scopekeep', ...extraArgs];
  const child = isWin
    ? spawn([NPX, ...args].map(quoteWinArg).join(' '), {
        cwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: true,
        windowsHide: true
      })
    : spawn(NPX, args, {
        cwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: false,
        windowsHide: true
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

  const send = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`MCP ${method} timed out. stderr: ${stderr.slice(-500)}`));
    }, 30000);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });

  return {
    child,
    send,
    stderr: () => stderr,
    async init() {
      const initRes = await send('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'scopekeep-e2e', version: '1.0' }
      });
      if (initRes.error) throw new Error(`initialize failed: ${JSON.stringify(initRes.error)}`);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    },
    async close() {
      try { child.stdin.end(); } catch (_) {}
      try { child.kill('SIGTERM'); } catch (_) {}
      await waitForExit(child);
    }
  };
}

function parseToolJson(msg) {
  const text = msg?.result?.content?.[0]?.text;
  if (!text) throw new Error(`tool returned no text: ${JSON.stringify(msg)}`);
  try { return JSON.parse(text); } catch { return { text }; }
}

export async function main() {
  const packDir = mkdtempSync(join(tmpdir(), 'scopekeep-pack-'));
  const workRoot = mkdtempSync(join(tmpdir(), 'scopekeep smoke 测试 '));
  const homeDir = join(workRoot, 'home dir');
  const sharedRepo = join(workRoot, 'shared repo');
  const sealedRepo = join(workRoot, 'sealed repo');
  const npmCache = join(packDir, 'npm-cache');
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(sharedRepo, { recursive: true });
  mkdirSync(sealedRepo, { recursive: true });
  mkdirSync(npmCache, { recursive: true });

  const npmEnv = {
    ...process.env,
    npm_config_cache: npmCache,
    npm_config_update_notifier: 'false'
  };

  try {
    run(NPM, ['pack', '--pack-destination', packDir], { cwd: REPO, env: npmEnv });
    const tarballName = readdirSync(packDir).find(name => name.endsWith('.tgz'));
    if (!tarballName) throw new Error('npm pack did not produce a tarball');
    const tarball = join(packDir, tarballName);

    for (const repo of [sharedRepo, sealedRepo]) {
      run('git', ['init', '-q'], { cwd: repo });
      run('git', ['config', 'user.email', 'smoke@example.com'], { cwd: repo });
      run('git', ['config', 'user.name', 'Smoke'], { cwd: repo });
      writeFileSync(join(repo, 'README.md'), '# smoke\n', 'utf8');
      run(NPM, ['init', '-y'], { cwd: repo, env: npmEnv });
      run(NPM, ['install', tarball], { cwd: repo, env: npmEnv, timeout: 180000 });
    }

    const baseEnv = {
      ...npmEnv,
      HOME: homeDir,
      USERPROFILE: homeDir,
      SCOPEKEEP_DIR: join(homeDir, '.scopekeep'),
      SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
      SCOPEKEEP_DISABLE_DB_ENCRYPTION: process.env.SCOPEKEEP_E2E_ENCRYPT === '1' ? '0' : '1',
      npm_config_yes: 'true'
    };

    const version = run(NPX, ['--no-install', 'scopekeep', '--version'], {
      cwd: sharedRepo,
      env: { ...baseEnv, SCOPEKEEP_WORKSPACE_ROOT: sharedRepo }
    });
    if (!version.stdout.trim()) throw new Error('npx scopekeep --version printed nothing');

    run(NPX, ['--no-install', 'scopekeep', 'init', '--mcp=vscode'], {
      cwd: sharedRepo,
      env: { ...baseEnv, SCOPEKEEP_WORKSPACE_ROOT: sharedRepo },
      timeout: 180000
    });
    if (!existsSync(join(sharedRepo, '.vscode', 'mcp.json'))) {
      throw new Error('init did not write .vscode/mcp.json');
    }

    const sharedEnv = { ...baseEnv, SCOPEKEEP_WORKSPACE_ROOT: sharedRepo };
    const doctorOut = run(NPX, ['--no-install', 'scopekeep', 'doctor', '--json'], {
      cwd: sharedRepo,
      env: sharedEnv,
      timeout: 180000
    });
    const doctorReport = JSON.parse(doctorOut.stdout);
    if (!doctorReport.ok || doctorReport.failures !== 0) {
      throw new Error(`doctor --json reported failures: ${doctorOut.stdout}`);
    }
    const core = startMcp(sharedRepo, sharedEnv);
    await core.init();
    const coreTools = await core.send('tools/list', {});
    const coreNames = (coreTools.result?.tools || []).map(t => t.name);
    if (coreNames.length !== 8) {
      throw new Error(`core profile expected 8 tools, got ${coreNames.length}: ${coreNames.join(',')}`);
    }
    const added = parseToolJson(await core.send('tools/call', {
      name: 'add_memory',
      arguments: { content: 'E2E smoke memory: workspace uses packed tarball install', importance: 0.9 }
    }));
    if (!added.id && !added.memory_id && !added.ref) {
      throw new Error(`add_memory did not return an id: ${JSON.stringify(added)}`);
    }
    const searched = parseToolJson(await core.send('tools/call', {
      name: 'search_memories',
      arguments: { query: 'packed tarball install' }
    }));
    const hits = searched.results || searched.memories || searched;
    if (!JSON.stringify(hits).includes('packed tarball')) {
      throw new Error(`search_memories missed the added memory: ${JSON.stringify(searched)}`);
    }
    await core.close();

    const full = startMcp(sharedRepo, sharedEnv, ['--profile', 'full']);
    await full.init();
    const fullTools = await full.send('tools/list', {});
    const fullCount = (fullTools.result?.tools || []).length;
    if (fullCount !== 23) throw new Error(`full profile expected 23 tools, got ${fullCount}`);
    await full.close();

    const exportPath = join(sharedRepo, 'export.jsonl');
    run(NPX, ['--no-install', 'scopekeep', 'export', exportPath], { cwd: sharedRepo, env: sharedEnv });
    const exported = readFileSync(exportPath, 'utf8');
    if (!exported.includes('packed tarball')) throw new Error('export did not include the added memory');

    const statusShared = run(NPX, ['--no-install', 'scopekeep', 'status'], { cwd: sharedRepo, env: sharedEnv });
    if (!/Mode:\s+shared/.test(statusShared.stdout)) {
      throw new Error(`expected shared mode, got: ${statusShared.stdout}`);
    }

    run(NPX, ['--no-install', 'scopekeep', 'init', '--mcp=vscode', '--sealed', '--minimal'], {
      cwd: sealedRepo,
      env: { ...baseEnv, SCOPEKEEP_WORKSPACE_ROOT: sealedRepo },
      timeout: 180000
    });
    const statusSealed = run(NPX, ['--no-install', 'scopekeep', 'status'], {
      cwd: sealedRepo,
      env: { ...baseEnv, SCOPEKEEP_WORKSPACE_ROOT: sealedRepo }
    });
    if (!/Mode:\s+sealed/.test(statusSealed.stdout)) {
      throw new Error(`expected sealed mode, got: ${statusSealed.stdout}`);
    }

    const hookPath = join(sharedRepo, 'node_modules', '@zainbaluch', 'scopekeep', 'hooks', 'persyst-hook.js');
    if (!existsSync(hookPath)) throw new Error(`packed hook missing: ${hookPath}`);
    const hook = spawnSync(process.execPath, [hookPath], {
      cwd: sharedRepo,
      encoding: 'utf8',
      timeout: 30000,
      input: JSON.stringify({
        hook_event_name: 'SessionStart',
        source: 'compact',
        cwd: sharedRepo,
        session_id: 'e2e-compact'
      }),
      env: { ...sharedEnv, SCOPEKEEP_HOOK_DISABLE_HTTP: '1' }
    });
    if (hook.status !== 0) throw new Error(`compact hook failed: ${hook.stderr}`);
    const hookOut = JSON.parse(hook.stdout.trim() || '{}');
    if (hookOut.hookSpecificOutput?.hookEventName !== 'SessionStart') {
      throw new Error(`compact hook did not return SessionStart output: ${hook.stdout}`);
    }

    console.log('E2E packed-tarball smoke test passed.');
  } finally {
    try { removeTree(packDir); } catch (err) {
      console.error(`cleanup warning for ${packDir}: ${err.message}`);
    }
    try { removeTree(workRoot); } catch (err) {
      console.error(`cleanup warning for ${workRoot}: ${err.message}`);
    }
  }
}

const invokedDirectly = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) {
  main().catch(err => {
    console.error(err.stack || err.message);
    process.exit(1);
  });
}

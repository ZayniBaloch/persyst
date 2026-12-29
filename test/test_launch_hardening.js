import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  canonicalizeWorkspaceRoot,
  hasUnexpandedTemplateToken,
  resolveWorkspaceRoot
} from '../src/workspace.js';
import {
  GENERAL_GUIDE,
  PINNED_PACKAGE,
  getServerConfig,
  installPostCommitHook,
  resolveAbsoluteNpxPath,
  resolveNpxCliPath,
  writeClaudeDesktopConfig,
  writeVSCodeConfig
} from '../bin/init.js';
import { mergeHookSettings } from '../bin/setup.js';
import { detectWsl2, findLaunchConfigIssues } from '../bin/diagnostics.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '..');
const INDEX_JS = join(REPO, 'index.js');
const TEMP_RM_OPTS = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };

test('#87 resolveWorkspaceRoot ignores unexpanded ${workspaceFolder} and honors CLAUDE_PROJECT_DIR', () => {
  assert.equal(hasUnexpandedTemplateToken('${workspaceFolder}'), true);
  assert.equal(hasUnexpandedTemplateToken('/repo/normal'), false);

  const base = mkdtempSync(join(tmpdir(), 'scopekeep-ws-87-'));
  const repoDir = join(base, 'real-repo');
  mkdirSync(repoDir, { recursive: true });

  const prevErr = console.error;
  const warnings = [];
  console.error = (...args) => warnings.push(args.join(' '));
  try {
    const resolvedFromClaude = resolveWorkspaceRoot({
      SCOPEKEEP_WORKSPACE_ROOT: '${workspaceFolder}',
      CLAUDE_PROJECT_DIR: repoDir
    });
    assert.equal(resolvedFromClaude, canonicalizeWorkspaceRoot(repoDir));
    assert.ok(warnings.some(w => /unexpanded template token/i.test(w)), 'must warn on unexpanded token');

    const resolvedClaudeOnly = resolveWorkspaceRoot({
      CLAUDE_PROJECT_DIR: repoDir
    });
    assert.equal(resolvedClaudeOnly, canonicalizeWorkspaceRoot(repoDir));
  } finally {
    console.error = prevErr;
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#87 generated configs use absolute process.execPath (no bare npx/node, no .cmd) and concrete path for global configs', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-cfg-87-'));
  const ws = join(base, 'ws');
  const claudeDesktopCfg = join(base, 'claude_desktop_config.json');
  mkdirSync(ws, { recursive: true });

  try {
    const globalCfg = getServerConfig('demo', ws, false);
    assert.equal(globalCfg.command, process.execPath);
    assert.equal(isAbsolute(globalCfg.command), true);
    assert.doesNotMatch(globalCfg.command, /\.(cmd|bat)$/i);
    assert.equal(globalCfg.env.SCOPEKEEP_WORKSPACE_ROOT, ws);
    assert.equal(hasUnexpandedTemplateToken(globalCfg.env.SCOPEKEEP_WORKSPACE_ROOT), false);

    assert.equal(writeClaudeDesktopConfig('demo', ws, claudeDesktopCfg), true);
    const cd = JSON.parse(readFileSync(claudeDesktopCfg, 'utf8'));
    assert.equal(cd.mcpServers.scopekeep.command, process.execPath);
    assert.equal(cd.mcpServers.scopekeep.env.SCOPEKEEP_WORKSPACE_ROOT, ws);

    assert.equal(writeVSCodeConfig('demo', ws), true);
    const vs = JSON.parse(readFileSync(join(ws, '.vscode', 'mcp.json'), 'utf8'));
    assert.equal(isAbsolute(vs.servers.scopekeep.command), true);
    assert.doesNotMatch(vs.servers.scopekeep.command, /\.(cmd|bat)$/i);
    assert.equal(vs.servers.scopekeep.env.SCOPEKEEP_WORKSPACE_ROOT, '${workspaceFolder}');

    // Post-commit hook never invokes bare npx
    spawnSync('git', ['init', '-q'], { cwd: ws });
    const hookPath = installPostCommitHook(ws);
    const hookContent = readFileSync(hookPath, 'utf8');
    assert.match(hookContent, new RegExp(process.execPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.doesNotMatch(hookContent, /^\s*npx\s+/m);
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#87 launching generated config under minimal GUI PATH (/usr/bin:/bin) and shell:false succeeds', async () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-minpath-87-'));
  const home = join(base, 'home');
  const ws = join(base, 'ws');
  mkdirSync(home, { recursive: true });
  mkdirSync(ws, { recursive: true });

  try {
    const cfg = getServerConfig('demo', ws, false);
    const minimalEnv = {
      HOME: home,
      USERPROFILE: home,
      PATH: process.platform === 'win32' ? (process.env.PATH || '') : '/usr/bin:/bin',
      NODE_ENV: 'production',
      SCOPEKEEP_DIR: join(home, '.scopekeep'),
      SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
      ...cfg.env
    };

    const child = spawn(cfg.command, cfg.args, {
      cwd: tmpdir(),
      env: minimalEnv,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });

    let buf = '';
    let stderr = '';
    const pending = new Map();
    let nextId = 1;
    child.stderr.on('data', d => { stderr += d.toString('utf8'); });
    child.stdout.on('data', d => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      }
    });

    const rpc = (method, params) => new Promise((resolveRpc, rejectRpc) => {
      const id = nextId++;
      const t = setTimeout(() => rejectRpc(new Error(`timeout ${method}; stderr=${stderr}`)), 20000);
      pending.set(id, m => { clearTimeout(t); resolveRpc(m); });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

    try {
      const init = await rpc('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'minpath-test', version: '1.0' }
      });
      assert.ok(init.result?.serverInfo);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
      const list = await rpc('tools/list', {});
      assert.equal(list.result?.tools?.length, 8);
      const add = await rpc('tools/call', {
        name: 'add_memory',
        arguments: { content: 'Decision: MinimalPath87 hardened config works with zero PATH dependency' }
      });
      assert.equal(add.result?.isError, undefined, JSON.stringify(add));
      const search = await rpc('tools/call', {
        name: 'search_memories',
        arguments: { query: 'MinimalPath87' }
      });
      assert.equal(search.result?.isError, undefined, JSON.stringify(search));
      assert.match(search.result.content[0].text, /MinimalPath87/);
    } finally {
      child.kill();
    }
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#87 doctor flags bare npx/node and unexpanded ${workspaceFolder} in global configs, plus detects WSL2', () => {
  const issues = findLaunchConfigIssues([
    ['Claude Desktop', { command: 'npx', args: ['-y', '@zainbaluch/scopekeep'], env: { SCOPEKEEP_WORKSPACE_ROOT: '${workspaceFolder}' } }, { globalConfig: true, guiClient: true }],
    ['Cursor', { command: process.execPath, args: [INDEX_JS], env: { SCOPEKEEP_WORKSPACE_ROOT: '/tmp/ws' } }, { globalConfig: true, guiClient: true }]
  ]);
  assert.ok(issues.some(i => /bare "npx"/i.test(i)), JSON.stringify(issues));
  assert.ok(issues.some(i => /unexpanded "\$\{workspaceFolder\}"/i.test(i)), JSON.stringify(issues));
  assert.equal(issues.some(i => /Cursor/.test(i)), false);

  const base = mkdtempSync(join(tmpdir(), 'scopekeep-wsl-87-'));
  const fakeProcWsl = join(base, 'proc_wsl');
  const fakeProcLinux = join(base, 'proc_linux');
  writeFileSync(fakeProcWsl, 'Linux version 5.15.153.1-microsoft-standard-WSL2\n', 'utf8');
  writeFileSync(fakeProcLinux, 'Linux version 6.8.0-generic (buildd@lcy02)\n', 'utf8');
  const prevEnv = process.env.SCOPEKEEP_PROC_VERSION_PATH;
  try {
    process.env.SCOPEKEEP_PROC_VERSION_PATH = fakeProcWsl;
    assert.equal(detectWsl2(fakeProcWsl), true);
    process.env.SCOPEKEEP_PROC_VERSION_PATH = fakeProcLinux;
    assert.equal(detectWsl2(fakeProcLinux), false);
  } finally {
    if (prevEnv === undefined) delete process.env.SCOPEKEEP_PROC_VERSION_PATH;
    else process.env.SCOPEKEEP_PROC_VERSION_PATH = prevEnv;
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#100 mergeHookSettings compact branch uses absolute process.execPath and never bare node', () => {
  const hookDest = '/tmp/scopekeep-hook-test/persyst-hook.js';
  const existing = {
    hooks: {
      SessionStart: [
        {
          matcher: 'startup',
          hooks: [{ type: 'command', command: `"${process.execPath}" "${hookDest}"` }]
        }
      ]
    }
  };
  const merged = mergeHookSettings(existing, hookDest);
  const compactGroup = merged.hooks.SessionStart.find(g => g.matcher === 'compact');
  assert.ok(compactGroup, 'must add a compact matcher group when existing matcher excludes compact');
  assert.equal(compactGroup.hooks[0].command, `"${process.execPath}" "${hookDest}"`);

  // Assert no hook command anywhere in merged settings starts with bare `node `
  for (const groups of Object.values(merged.hooks)) {
    for (const group of groups) {
      for (const hook of group.hooks || []) {
        assert.doesNotMatch(
          hook.command,
          /^\s*node\s+/,
          `hook command must not start with bare node: ${hook.command}`
        );
      }
    }
  }
});

test('#100 getServerConfig & installPostCommitHook never emit .cmd/.bat or bare npx when resolveNpxCliPath() === null', () => {
  const base = mkdtempSync(join(tmpdir(), 'scopekeep-fallback-100-'));
  const wsWin = join(base, 'ws-win');
  const wsPosix = join(base, 'ws-posix');
  const wsNone = join(base, 'ws-none');
  mkdirSync(wsWin, { recursive: true });
  mkdirSync(wsPosix, { recursive: true });
  mkdirSync(wsNone, { recursive: true });

  try {
    // 1. win32 with only npx.cmd present -> wraps via cmd /c <abs npx.cmd>, never command: *.cmd
    const winNode = 'C:\\volta\\bin\\node.exe';
    const winNpxCmd = 'C:\\volta\\bin\\npx.cmd';
    const winExists = p => p === winNpxCmd;
    const winWarnings = [];
    const winCfg = getServerConfig('demo', wsWin, true, {
      nodeExecPath: winNode,
      platform: 'win32',
      exists: winExists,
      localEntry: 'C:\\Temp\\npm-cache\\_npx\\123\\index.js',
      resolveNpxCli: () => null,
      resolveAbsNpx: () => resolveAbsoluteNpxPath(winNode, { platform: 'win32', exists: winExists, env: {} }),
      comSpec: 'C:\\Windows\\System32\\cmd.exe',
      warn: msg => winWarnings.push(msg)
    });
    assert.equal(winCfg.command, 'C:\\Windows\\System32\\cmd.exe');
    assert.doesNotMatch(winCfg.command, /\.(cmd|bat)$/i);
    assert.notEqual(winCfg.command, 'npx');
    assert.deepEqual(winCfg.args, ['/c', winNpxCmd, '-y', PINNED_PACKAGE]);
    assert.equal(winWarnings.length, 0);

    spawnSync('git', ['init', '-q'], { cwd: wsWin });
    const winHook = installPostCommitHook(wsWin, {
      nodeExecPath: winNode,
      platform: 'win32',
      exists: winExists,
      localEntry: 'C:\\Temp\\npm-cache\\_npx\\123\\index.js',
      resolveNpxCli: () => null,
      resolveAbsNpx: () => resolveAbsoluteNpxPath(winNode, { platform: 'win32', exists: winExists, env: {} }),
      comSpec: 'C:\\Windows\\System32\\cmd.exe',
      warn: msg => winWarnings.push(msg)
    });
    const winHookText = readFileSync(winHook, 'utf8');
    assert.match(winHookText, /cmd\.exe' \/c 'C:\\volta\\bin\\npx\.cmd'/);
    assert.doesNotMatch(winHookText, /^'[^']*\.(cmd|bat)'/m);

    // 2. posix with sibling absolute npx -> emits absolute npx path
    const posixNode = '/opt/volta/bin/node';
    const posixNpx = '/opt/volta/bin/npx';
    const posixExists = p => p === posixNpx;
    const posixCfg = getServerConfig('demo', wsPosix, true, {
      nodeExecPath: posixNode,
      platform: 'linux',
      exists: posixExists,
      localEntry: '/tmp/_npx/abc/index.js',
      resolveNpxCli: () => null,
      resolveAbsNpx: () => resolveAbsoluteNpxPath(posixNode, { platform: 'linux', exists: posixExists, env: {} })
    });
    assert.equal(posixCfg.command, posixNpx);
    assert.deepEqual(posixCfg.args, ['-y', PINNED_PACKAGE]);

    // 3. Nothing resolves (no npx-cli.js, no absolute npx) on posix & win32 ->
    //    never emits bare npx or .cmd/.bat, emits stderr warning, and doctor flags transient _npx / missing path
    const noneWarnings = [];
    const transientEntry = '/tmp/.npm/_npx/deadbeef/node_modules/@zainbaluch/scopekeep/index.js';
    const noneCfg = getServerConfig('demo', wsNone, true, {
      nodeExecPath: '/custom/node',
      platform: 'linux',
      exists: () => false,
      localEntry: transientEntry,
      resolveNpxCli: () => null,
      resolveAbsNpx: () => null,
      warn: msg => noneWarnings.push(msg)
    });
    assert.equal(noneCfg.command, '/custom/node');
    assert.notEqual(noneCfg.command, 'npx');
    assert.doesNotMatch(noneCfg.command, /\.(cmd|bat)$/i);
    assert.ok(noneWarnings.some(w => /Could not resolve an absolute npx/i.test(w)), JSON.stringify(noneWarnings));

    const doctorIssues = findLaunchConfigIssues(
      [['Cursor', noneCfg, { globalConfig: true, guiClient: true }]],
      { exists: p => p === '/custom/node' }
    );
    assert.ok(doctorIssues.some(i => /transient npx cache path/i.test(i)), JSON.stringify(doctorIssues));

    spawnSync('git', ['init', '-q'], { cwd: wsNone });
    const hookWarnings = [];
    const noneHook = installPostCommitHook(wsNone, {
      nodeExecPath: '/custom/node',
      platform: 'linux',
      exists: () => false,
      localEntry: transientEntry,
      resolveNpxCli: () => null,
      resolveAbsNpx: () => null,
      warn: msg => hookWarnings.push(msg)
    });
    const noneHookText = readFileSync(noneHook, 'utf8');
    assert.doesNotMatch(noneHookText, /(^|\s)'?npx'?\s+-y/m);
    assert.match(noneHookText, /'\/custom\/node'/);
    assert.ok(hookWarnings.some(w => /Could not resolve an absolute npx/i.test(w)), JSON.stringify(hookWarnings));

    // 4. resolveNpxCliPath checks npm prefix -g fallback before returning null
    const prefixCli = '/opt/global-npm/lib/node_modules/npm/bin/npx-cli.js';
    assert.equal(
      resolveNpxCliPath('/isolated/node', {
        platform: 'linux',
        exists: p => p === prefixCli,
        requireFn: { resolve: () => { throw new Error('not found'); } },
        runNpmPrefix: () => '/opt/global-npm'
      }),
      prefixCli
    );
    assert.equal(
      resolveAbsoluteNpxPath('/isolated/node', { platform: 'linux', exists: () => false, env: {} }),
      null
    );
  } finally {
    rmSync(base, TEMP_RM_OPTS);
  }
});

test('#100 GENERAL_GUIDE recommends scopekeep init --mcp=<editor> and never bare npx', () => {
  assert.match(GENERAL_GUIDE, /scopekeep init --mcp=<editor>/);
  assert.doesNotMatch(GENERAL_GUIDE, /\*\*Command:\*\*\s*`npx`/);
  assert.match(GENERAL_GUIDE, /absolute Node binary path/i);
  assert.match(GENERAL_GUIDE, /minimal `PATH`/i);
  assert.match(GENERAL_GUIDE, /EINVAL/);
});

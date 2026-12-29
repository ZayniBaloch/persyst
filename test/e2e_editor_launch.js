#!/usr/bin/env node

/**
 * e2e_editor_launch.js — "Launch Like the Editor" E2E Verification Suite (#85)
 *
 * Tests real MCP client launch conditions end-to-end across Linux, macOS, and Windows:
 *   1. Cross-Node local launch (install under NODE_A, run under NODE_B)
 *   2. Cross-Node shared ~/.npm/_npx cache launch (NODE_A -> NODE_B sharing HOME)
 *   3. GUI minimal-PATH launch (generated claude-desktop + cursor configs under minimal PATH)
 *      + negative regression assertion proving bare `npx` fails under minimal PATH
 *   4. Direct `shell: false` spawn (no Windows CVE-2024-27980 .cmd EINVAL)
 *   5. Spaces in HOME and workspace path, launched from a different cwd
 *   6. Claude Code `CLAUDE_PROJECT_DIR` launch from cwd = tmpdir() without SCOPEKEEP_WORKSPACE_ROOT
 *
 * Every scenario executes a full encrypted stdio MCP JSON-RPC round trip:
 *   initialize -> notifications/initialized -> tools/list (8 core tools) ->
 *   tools/call(add_memory) -> tools/call(search_memories) + on-disk encryption check.
 */

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeWorkspaceId } from '../src/workspace.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '..');
const IS_WIN = process.platform === 'win32';
const TEMP_RM_OPTS = { recursive: true, force: true, maxRetries: 6, retryDelay: 150 };

const NODE_A = process.env.SCOPEKEEP_TEST_NODE_A || process.execPath;
const NODE_B = process.env.SCOPEKEEP_TEST_NODE_B || process.execPath;

function quoteWinArg(value) {
  const text = String(value);
  if (text.length > 0 && !/[\s"&<>|^]/.test(text)) return text;
  return `"${text.replace(/"/g, '\\"')}"`;
}

function spawnShellSafe(command, args, options) {
  if (IS_WIN) {
    return spawnSync([command, ...args].map(quoteWinArg).join(' '), {
      ...options,
      shell: true
    });
  }
  return spawnSync(command, args, {
    ...options,
    shell: false
  });
}

function resolveSiblingBin(nodePath, name) {
  const dir = dirname(nodePath);
  const candidates = IS_WIN
    ? [join(dir, `${name}.cmd`), join(dir, `${name}.exe`), join(dir, name)]
    : [join(dir, name)];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return IS_WIN ? `${name}.cmd` : name;
}

function resolveSiblingNpxCli(nodePath) {
  const dir = dirname(nodePath);
  const candidates = [
    resolve(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    resolve(dir, '..', 'libexec', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    resolve(dir, 'node_modules', 'npm', 'bin', 'npx-cli.js'),
    resolve(dir, '..', 'node_modules', 'npm', 'bin', 'npx-cli.js')
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

function assertEncryptedWorkspaceDb(scopeKeepDir, expectedWorkspaceRoot = null) {
  const wsBase = join(scopeKeepDir, 'workspaces');
  assert.equal(existsSync(wsBase), true, `Expected workspaces dir at ${wsBase}`);
  const dirs = readdirSync(wsBase);
  assert.ok(dirs.length >= 1, `Expected at least one workspace dir in ${wsBase}`);
  const wsId = expectedWorkspaceRoot ? computeWorkspaceId(expectedWorkspaceRoot) : dirs[0];
  assert.ok(dirs.includes(wsId), `Expected workspace id ${wsId} in ${JSON.stringify(dirs)}`);
  const dbPath = join(wsBase, wsId, 'scopekeep.db');
  assert.equal(existsSync(dbPath), true, `Expected DB at ${dbPath}`);
  const header = readFileSync(dbPath).subarray(0, 16).toString('binary');
  assert.notEqual(header, 'SQLite format 3\u0000', `DB at ${dbPath} must be encrypted on disk (not plaintext SQLite)`);
}

function runMcpRoundTrip({
  label,
  command,
  args,
  cwd,
  env,
  marker,
  shell = false,
  timeoutMs = 30000
}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd,
      env,
      shell,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });

    let stdoutBuf = '';
    let stderr = '';
    const nonJsonLines = [];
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

    child.on('error', (err) => fail(new Error(`[${label}] spawn error (${command}): ${err.message}`)));
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      let idx;
      while ((idx = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, idx).trim();
        stdoutBuf = stdoutBuf.slice(idx + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch (_) {
          nonJsonLines.push(line);
          continue;
        }
        if (msg && Object.prototype.hasOwnProperty.call(msg, 'id') && pending.has(msg.id)) {
          const resolver = pending.get(msg.id);
          pending.delete(msg.id);
          resolver(msg);
        }
      }
    });

    child.on('exit', (code, signal) => {
      if (!settled && pending.size > 0) {
        fail(new Error(`[${label}] server exited prematurely (code=${code}, signal=${signal}). stderr:\n${stderr}`));
      }
    });

    const rpc = (method, params) => new Promise((res, rej) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        rej(new Error(`[${label}] RPC timeout on ${method}. stderr:\n${stderr}`));
      }, timeoutMs);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        res(msg);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

    (async () => {
      try {
        const init = await rpc('initialize', {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'e2e-editor-launch', version: '1.0.0' }
        });
        assert.ok(init.result?.serverInfo, `[${label}] initialize failed: ${JSON.stringify(init)}`);
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

        const toolsRes = await rpc('tools/list', {});
        const tools = toolsRes.result?.tools || [];
        assert.equal(tools.length, 8, `[${label}] expected 8 core tools, got ${tools.length}: ${JSON.stringify(tools.map(t => t.name))}`);

        const addRes = await rpc('tools/call', {
          name: 'add_memory',
          arguments: { content: `Decision: ${marker} persisted via editor launch E2E` }
        });
        assert.equal(addRes.result?.isError, undefined, `[${label}] add_memory isError: ${JSON.stringify(addRes)}`);
        const addText = addRes.result?.content?.[0]?.text || '';
        assert.doesNotMatch(addText, /"error"\s*:/i, `[${label}] add_memory returned error payload: ${addText}`);

        const searchRes = await rpc('tools/call', {
          name: 'search_memories',
          arguments: { query: marker }
        });
        assert.equal(searchRes.result?.isError, undefined, `[${label}] search_memories isError: ${JSON.stringify(searchRes)}`);
        const searchText = searchRes.result?.content?.[0]?.text || '';
        assert.match(searchText, new RegExp(marker), `[${label}] search_memories did not return stored memory: ${searchText}`);

        assert.deepEqual(nonJsonLines, [], `[${label}] stdout polluted with non-JSON lines: ${JSON.stringify(nonJsonLines)}`);

        settled = true;
        cleanup();
        resolvePromise();
      } catch (err) {
        fail(err);
      }
    })();
  });
}

function packTarball(outDir) {
  const npmBin = resolveSiblingBin(NODE_A, 'npm');
  const res = spawnShellSafe(npmBin, ['pack', '--pack-destination', outDir, '--silent'], {
    cwd: REPO,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60000
  });
  assert.equal(res.status, 0, `npm pack failed: ${res.stderr}\n${res.stdout}`);
  const filename = String(res.stdout || '').trim().split(/\r?\n/).pop();
  const tarball = join(outDir, filename);
  assert.equal(existsSync(tarball), true, `Expected packed tarball at ${tarball}`);
  return tarball;
}

function getClaudeDesktopPath(home) {
  if (process.platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  }
  if (IS_WIN) {
    return join(home, 'AppData', 'Roaming', 'Claude', 'claude_desktop_config.json');
  }
  return join(home, '.config', 'Claude', 'claude_desktop_config.json');
}

async function main() {
  const root = mkdtempSync(join(tmpdir(), 'scopekeep-editor-launch-'));
  console.log(`[e2e:editors] Platform=${process.platform}/${process.arch} NODE_A=${NODE_A} NODE_B=${NODE_B}`);

  try {
    const packDir = join(root, 'pack');
    mkdirSync(packDir, { recursive: true });
    const tarball = packTarball(packDir);

    // ------------------------------------------------------------------
    // Scenario 1: Cross-Node local launch (install under NODE_A -> launch under NODE_B)
    // ------------------------------------------------------------------
    {
      const installDir = join(root, 's1-install');
      const home = join(root, 's1-home');
      const ws = join(root, 's1-ws');
      mkdirSync(installDir, { recursive: true });
      mkdirSync(home, { recursive: true });
      mkdirSync(ws, { recursive: true });

      const npmA = resolveSiblingBin(NODE_A, 'npm');
      const inst = spawnShellSafe(npmA, ['install', '--no-audit', '--no-fund', '--prefix', installDir, tarball], {
        cwd: installDir,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 120000
      });
      assert.equal(inst.status, 0, `[s1] npm install under NODE_A failed: ${inst.stderr}\n${inst.stdout}`);

      const installedEntry = join(installDir, 'node_modules', '@zainbaluch', 'scopekeep', 'index.js');
      assert.equal(existsSync(installedEntry), true, `Missing installed entry ${installedEntry}`);

      const skDir = join(home, '.scopekeep');
      await runMcpRoundTrip({
        label: 'scenario-1-cross-node-local',
        command: NODE_B,
        args: [installedEntry],
        cwd: ws,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          HOME: home,
          USERPROFILE: home,
          SCOPEKEEP_DIR: skDir,
          SCOPEKEEP_WORKSPACE_ROOT: ws,
          SCOPEKEEP_DISABLE_DB_ENCRYPTION: '0',
          SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1'
        },
        marker: 'EditorLaunchS1CrossNodeLocal'
      });
      assertEncryptedWorkspaceDb(skDir, ws);
      console.log('  [PASS] Scenario 1: Cross-Node local launch (NODE_A install -> NODE_B encrypted round trip)');
    }

    // ------------------------------------------------------------------
    // Scenario 2: Cross-Node shared ~/.npm/_npx cache launch
    // ------------------------------------------------------------------
    {
      const sharedHome = join(root, 's2-shared-home');
      const ws = join(root, 's2-ws');
      mkdirSync(sharedHome, { recursive: true });
      mkdirSync(ws, { recursive: true });

      const npmCache = join(sharedHome, '.npm');
      const npxCliA = resolveSiblingNpxCli(NODE_A);
      const npxCliB = resolveSiblingNpxCli(NODE_B);

      const warmCmd = npxCliA ? NODE_A : resolveSiblingBin(NODE_A, 'npx');
      const warmArgs = npxCliA
        ? [npxCliA, '-y', '--package', tarball, 'scopekeep', '--version']
        : ['-y', '--package', tarball, 'scopekeep', '--version'];
      const warm = (npxCliA || !IS_WIN)
        ? spawnSync(warmCmd, warmArgs, {
            cwd: ws,
            encoding: 'utf8',
            shell: false,
            windowsHide: true,
            timeout: 120000,
            env: {
              ...process.env,
              HOME: sharedHome,
              USERPROFILE: sharedHome,
              npm_config_cache: npmCache,
              PATH: `${dirname(NODE_A)}${IS_WIN ? ';' : ':'}${process.env.PATH || ''}`
            }
          })
        : spawnShellSafe(warmCmd, warmArgs, {
            cwd: ws,
            encoding: 'utf8',
            windowsHide: true,
            timeout: 120000,
            env: {
              ...process.env,
              HOME: sharedHome,
              USERPROFILE: sharedHome,
              npm_config_cache: npmCache,
              PATH: `${dirname(NODE_A)}${IS_WIN ? ';' : ':'}${process.env.PATH || ''}`
            }
          });
      assert.equal(warm.status, 0, `[s2] npx warm under NODE_A failed: ${warm.stderr}\n${warm.stdout}`);

      const launchCmd = npxCliB ? NODE_B : resolveSiblingBin(NODE_B, 'npx');
      const launchArgs = npxCliB
        ? [npxCliB, '-y', '--package', tarball, 'scopekeep']
        : ['-y', '--package', tarball, 'scopekeep'];
      const skDir = join(sharedHome, '.scopekeep');
      await runMcpRoundTrip({
        label: 'scenario-2-cross-node-npx-cache',
        command: launchCmd,
        args: launchArgs,
        cwd: ws,
        shell: !npxCliB && IS_WIN,
        timeoutMs: 60000,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          HOME: sharedHome,
          USERPROFILE: sharedHome,
          npm_config_cache: npmCache,
          SCOPEKEEP_DIR: skDir,
          SCOPEKEEP_WORKSPACE_ROOT: ws,
          SCOPEKEEP_DISABLE_DB_ENCRYPTION: '0',
          SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
          PATH: `${dirname(NODE_B)}${IS_WIN ? ';' : ':'}${process.env.PATH || ''}`
        },
        marker: 'EditorLaunchS2SharedNpxCache'
      });
      assertEncryptedWorkspaceDb(skDir, ws);
      console.log('  [PASS] Scenario 2: Cross-Node shared ~/.npm/_npx cache launch (encrypted round trip)');
    }

    // ------------------------------------------------------------------
    // Scenario 3 & 4: Generated editor config (minimal GUI PATH + Windows shell:false)
    //                 + negative assertion that bare `npx` fails under minimal PATH
    // ------------------------------------------------------------------
    {
      const home = join(root, 's3-home');
      const ws = join(root, 's3-ws');
      mkdirSync(home, { recursive: true });
      mkdirSync(ws, { recursive: true });
      const appData = join(home, 'AppData', 'Roaming');
      const cdPath = getClaudeDesktopPath(home);

      const initRes = spawnSync(NODE_B, [join(REPO, 'index.js'), 'init', '--minimal', '--mcp=claude-desktop,cursor'], {
        cwd: ws,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 45000,
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          APPDATA: appData,
          CLAUDE_DESKTOP_CONFIG_PATH: cdPath,
          SCOPEKEEP_DIR: join(home, '.scopekeep'),
          SCOPEKEEP_WORKSPACE_ROOT: ws
        }
      });
      assert.equal(initRes.status, 0, `[s3] init failed: ${initRes.stdout}\n${initRes.stderr}`);

      const cdCfg = JSON.parse(readFileSync(cdPath, 'utf8')).mcpServers.scopekeep;
      const cursorCfg = JSON.parse(readFileSync(join(home, '.cursor', 'mcp.json'), 'utf8')).mcpServers.scopekeep;
      const selfTestBareNpx = process.env.SCOPEKEEP_E2E_SELFTEST_BARE_NPX === '1';

      const buildScenario34LaunchEnv = (skDir, cfgEnv) => (IS_WIN
        ? {
            SystemRoot: process.env.SystemRoot || 'C:\\Windows',
            COMSPEC: process.env.COMSPEC || 'C:\\Windows\\System32\\cmd.exe',
            TEMP: tmpdir(),
            TMP: tmpdir(),
            HOME: home,
            USERPROFILE: home,
            APPDATA: appData,
            NODE_ENV: 'production',
            SCOPEKEEP_DIR: skDir,
            SCOPEKEEP_DISABLE_DB_ENCRYPTION: '0',
            SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
            ...cfgEnv
          }
        : {
            HOME: home,
            PATH: '/usr/bin:/bin',
            NODE_ENV: 'production',
            SCOPEKEEP_DIR: skDir,
            SCOPEKEEP_DISABLE_DB_ENCRYPTION: '0',
            SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1',
            ...cfgEnv
          });

      if (selfTestBareNpx) {
        cursorCfg.command = 'npx';
        cursorCfg.args = ['-y', '--package', tarball, 'scopekeep'];
      }

      for (const [clientName, cfg] of [['claude-desktop', cdCfg], ['cursor', cursorCfg]]) {
        const skDir = join(home, `.scopekeep-${clientName}`);
        const launchEnv = buildScenario34LaunchEnv(skDir, cfg.env);

        await runMcpRoundTrip({
          label: `scenario-3-4-generated-${clientName}`,
          command: cfg.command,
          args: cfg.args,
          cwd: tmpdir(),
          shell: false,
          env: launchEnv,
          marker: `EditorLaunchS34_${clientName.replace('-', '_')}`
        });
        assert.notEqual(cfg.command, 'npx', `${clientName} must not write bare npx`);
        assert.notEqual(cfg.command, 'node', `${clientName} must not write bare node`);
        if (IS_WIN) {
          assert.doesNotMatch(cfg.command, /\.(cmd|bat)$/i, `${clientName} must not point to .cmd/.bat on Windows`);
        }
        assertEncryptedWorkspaceDb(skDir, ws);
      }

      // Negative regression assertion (#106): feed a synthetic bare-npx (and on
      // Windows, npx.cmd) config through the exact same runMcpRoundTrip harness
      // and Scenario 3 & 4 launchEnv so the suite proves it catches regressions.
      const negativeArgs = ['-y', '--package', tarball, 'scopekeep'];
      if (!IS_WIN) {
        if (existsSync('/usr/bin/npx') || existsSync('/bin/npx')) {
          console.log('  [SKIP] Scenario 3/4 bare-npx negative guard skipped: /usr/bin/npx or /bin/npx exists on this runner');
        } else {
          await assert.rejects(
            () => runMcpRoundTrip({
              label: 'scenario-3-4-negative-bare-npx',
              command: 'npx',
              args: negativeArgs,
              cwd: tmpdir(),
              shell: false,
              timeoutMs: 10000,
              env: buildScenario34LaunchEnv(join(home, '.scopekeep-neg-npx'), cursorCfg.env),
              marker: 'EditorLaunchNegativeBareNpx'
            }),
            /spawn error|exited prematurely|RPC timeout/i,
            'Negative assertion failed: bare npx unexpectedly succeeded under PATH=/usr/bin:/bin'
          );
        }
      } else {
        const winNegativeCommands = ['npx', 'npx.cmd'];
        const siblingNpxCmd = join(dirname(NODE_B), 'npx.cmd');
        if (existsSync(siblingNpxCmd)) {
          winNegativeCommands.push(siblingNpxCmd);
        }
        for (const badCmd of winNegativeCommands) {
          await assert.rejects(
            () => runMcpRoundTrip({
              label: `scenario-3-4-negative-${badCmd}`,
              command: badCmd,
              args: negativeArgs,
              cwd: tmpdir(),
              shell: false,
              timeoutMs: 10000,
              env: buildScenario34LaunchEnv(join(home, '.scopekeep-neg-win'), cursorCfg.env),
              marker: 'EditorLaunchNegativeWinCmd'
            }),
            /spawn error|exited prematurely|RPC timeout|EINVAL|ENOENT/i,
            `Negative assertion failed: ${badCmd} unexpectedly succeeded under Windows shell:false minimal env`
          );
        }
      }
      console.log('  [PASS] Scenario 3 & 4: Minimal GUI PATH + direct shell:false spawn + bare-npx negative guard');
    }

    // ------------------------------------------------------------------
    // Scenario 5: Spaces in HOME and workspace path, launched from cwd = tmpdir()
    // ------------------------------------------------------------------
    {
      const spacedHome = join(root, 'User Name');
      const spacedWs = join(spacedHome, 'My ScopeKeep Repo');
      mkdirSync(spacedWs, { recursive: true });
      const skDir = join(spacedHome, '.scopekeep');

      await runMcpRoundTrip({
        label: 'scenario-5-spaces-in-paths',
        command: NODE_B,
        args: [join(REPO, 'index.js')],
        cwd: tmpdir(),
        shell: false,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          HOME: spacedHome,
          USERPROFILE: spacedHome,
          SCOPEKEEP_DIR: skDir,
          SCOPEKEEP_WORKSPACE_ROOT: spacedWs,
          SCOPEKEEP_DISABLE_DB_ENCRYPTION: '0',
          SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1'
        },
        marker: 'EditorLaunchS5SpacesInPath'
      });
      assertEncryptedWorkspaceDb(skDir, spacedWs);
      console.log('  [PASS] Scenario 5: Spaces in HOME & workspace path from external cwd');
    }

    // ------------------------------------------------------------------
    // Scenario 6: Claude Code CLAUDE_PROJECT_DIR from cwd = tmpdir() without SCOPEKEEP_WORKSPACE_ROOT
    // ------------------------------------------------------------------
    {
      const home = join(root, 's6-home');
      const claudeRepo = join(root, 's6-claude-project');
      mkdirSync(home, { recursive: true });
      mkdirSync(claudeRepo, { recursive: true });
      const skDir = join(home, '.scopekeep');
      const env = { ...process.env };
      delete env.SCOPEKEEP_WORKSPACE_ROOT;
      delete env.PERSYST_WORKSPACE_ROOT;
      delete env.SCOPEKEEP_WORKSPACE_ID;

      await runMcpRoundTrip({
        label: 'scenario-6-claude-project-dir',
        command: NODE_B,
        args: [join(REPO, 'index.js')],
        cwd: tmpdir(),
        shell: false,
        env: {
          ...env,
          NODE_ENV: 'production',
          HOME: home,
          USERPROFILE: home,
          SCOPEKEEP_DIR: skDir,
          CLAUDE_PROJECT_DIR: claudeRepo,
          SCOPEKEEP_DISABLE_DB_ENCRYPTION: '0',
          SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS: '1'
        },
        marker: 'EditorLaunchS6ClaudeProjectDir'
      });
      assertEncryptedWorkspaceDb(skDir, claudeRepo);
      console.log('  [PASS] Scenario 6: Claude Code CLAUDE_PROJECT_DIR workspace resolution');
    }

    console.log('[e2e:editors] ALL 6 EDITOR LAUNCH SCENARIOS PASSED!');
  } finally {
    rmSync(root, TEMP_RM_OPTS);
  }
}

main().catch((err) => {
  console.error('[e2e:editors] FAILED:', err);
  process.exit(1);
});

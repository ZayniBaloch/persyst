import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import Module, { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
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
import { join, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '..');

function runNode(scriptPath, args = [], { env = {}, stdinText = null, timeoutMs = 10000 } = {}) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: REPO_ROOT,
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk.toString(); });
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      rejectRun(new Error(`Timed out running ${scriptPath} ${args.join(' ')}`));
    }, timeoutMs);

    child.on('error', err => {
      clearTimeout(timer);
      rejectRun(err);
    });

    child.on('exit', code => {
      clearTimeout(timer);
      resolveRun({ code, stdout, stderr });
    });

    if (stdinText !== null) {
      child.stdin.write(stdinText);
    }
    child.stdin.end();
  });
}

test('CLI, Hook, Paths, Extension, and Docs Fixes', async (t) => {
  await t.test('1. src/paths.js resolves modern ~/.scopekeep paths and reads gateway token', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'scopekeep-paths-'));
    const tokenFile = join(tempDir, 'gateway-token');
    writeFileSync(tokenFile, 'test-token-123456\n', 'utf8');

    const prevTokenFile = process.env.PERSYST_TOKEN_FILE;
    const prevScopeDir = process.env.SCOPEKEEP_DIR;
    const prevApiKey = process.env.PERSYST_API_KEY;
    const prevScopeKey = process.env.SCOPEKEEP_API_KEY;
    try {
      delete process.env.PERSYST_API_KEY;
      delete process.env.SCOPEKEEP_API_KEY;
      process.env.SCOPEKEEP_DIR = tempDir;
      process.env.PERSYST_TOKEN_FILE = tokenFile;

      const { getScopeKeepDir, getGatewayTokenPath, readGatewayToken } = await import('../src/paths.js');
      assert.equal(getScopeKeepDir(), tempDir);
      assert.equal(getGatewayTokenPath(), tokenFile);
      assert.equal(readGatewayToken(), 'test-token-123456');
    } finally {
      if (prevTokenFile === undefined) delete process.env.PERSYST_TOKEN_FILE;
      else process.env.PERSYST_TOKEN_FILE = prevTokenFile;
      if (prevScopeDir === undefined) delete process.env.SCOPEKEEP_DIR;
      else process.env.SCOPEKEEP_DIR = prevScopeDir;
      if (prevApiKey === undefined) delete process.env.PERSYST_API_KEY;
      else process.env.PERSYST_API_KEY = prevApiKey;
      if (prevScopeKey === undefined) delete process.env.SCOPEKEEP_API_KEY;
      else process.env.SCOPEKEEP_API_KEY = prevScopeKey;
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  await t.test('2. bin/aider.js uses defined scopekeepPath without ReferenceError', () => {
    const aiderSource = readFileSync(join(REPO_ROOT, 'bin', 'aider.js'), 'utf8');
    assert.ok(aiderSource.includes('const scopekeepPath = resolve('), 'aider.js should define scopekeepPath');
    assert.ok(aiderSource.includes('args: [scopekeepPath]'), 'aider.js should pass scopekeepPath');
  });

  await t.test('3. index.js monitor subcommand forwards Bearer token to authenticated gateway', async () => {
    const seenAuth = [];
    const server = http.createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', service: 'scopekeep', version: '3.0.0-alpha.2', memories: 2, uptime_seconds: 1, sse_clients: 0 }));
        return;
      }
      if (req.url === '/stats') {
        seenAuth.push(req.headers.authorization || null);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ content: { total_chars: 20, raw_tokens_exact: 5, avg_chars: 10 }, namespaces: [], agents: [] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
    const { port } = server.address();

    try {
      const result = await runNode(
        join(REPO_ROOT, 'index.js'),
        ['monitor', '--context', '--port', String(port)],
        { env: { PERSYST_API_KEY: 'monitor-secret-token' } }
      );
      assert.equal(result.code, 0, `monitor should exit 0, stderr=${result.stderr}`);
      assert.ok(result.stdout.includes('SCOPEKEEP CONTEXT SNAPSHOT'), 'monitor should render ScopeKeep header');
      assert.deepEqual(seenAuth, ['Bearer monitor-secret-token']);
    } finally {
      server.close();
    }
  });

  await t.test('4. hooks/persyst-hook.js shares SCOPEKEEP_DIR/queue and sends Bearer auth', async () => {
    const tempScopeDir = mkdtempSync(join(tmpdir(), 'scopekeep-hook-'));
    const seenAuth = [];
    const server = http.createServer((req, res) => {
      seenAuth.push(req.headers.authorization || null);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        content: [{
          type: 'text',
          text: JSON.stringify({ results: [{ id: 1, content: 'Preference: Use strict types' }] })
        }]
      }));
    });

    await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
    const { port } = server.address();

    try {
      const payload = JSON.stringify({
        hook_event_name: 'UserPromptSubmit',
        prompt: 'Please help me configure the PostgreSQL connection pool for production.',
        session_id: 'sess-1',
        cwd: REPO_ROOT
      });
      const result = await runNode(
        join(REPO_ROOT, 'hooks', 'persyst-hook.js'),
        [],
        {
          env: {
            SCOPEKEEP_DIR: tempScopeDir,
            PORT: String(port),
            SCOPEKEEP_API_KEY: 'hook-secret-token'
          },
          stdinText: payload
        }
      );

      assert.equal(result.code, 0, `hook should exit 0, stderr=${result.stderr}`);
      assert.deepEqual(seenAuth, ['Bearer hook-secret-token']);
      const queuedFiles = readdirSync(join(tempScopeDir, 'queue')).filter(f => f.endsWith('.json'));
      assert.equal(queuedFiles.length, 1, 'hook should enqueue job in SCOPEKEEP_DIR/queue');
      const output = JSON.parse(result.stdout.trim());
      assert.ok(output.hookSpecificOutput.additionalContext.includes('Preference: Use strict types'));
    } finally {
      server.close();
      rmSync(tempScopeDir, { recursive: true, force: true });
    }
  });

  await t.test('5. vscode-extension defaults to pinned scopekeep@<version> and activates cleanly', () => {
    const rootPkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
    const extPkg = JSON.parse(readFileSync(join(REPO_ROOT, 'vscode-extension', 'package.json'), 'utf8'));
    assert.equal(extPkg.contributes.configuration.properties['scopekeep.package'].default, `scopekeep@${rootPkg.version}`);

    const require = createRequire(import.meta.url);
    const registeredCommands = [];
    const mockVscode = {
      workspace: {
        workspaceFolders: [],
        getConfiguration: () => ({ get: (_k, def) => def })
      },
      window: {
        registerTreeDataProvider: () => ({ dispose() {} }),
        showWarningMessage: () => {},
        showInformationMessage: () => {},
        showErrorMessage: () => {}
      },
      commands: {
        registerCommand: (id) => { registeredCommands.push(id); return { dispose() {} }; }
      },
      EventEmitter: class { constructor() { this.event = () => {}; } fire() {} dispose() {} },
      TreeItem: class {},
      TreeItemCollapsibleState: { None: 0 },
      ThemeIcon: class {},
      MarkdownString: class {}
    };

    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
      if (request === 'vscode') return mockVscode;
      return originalLoad.call(this, request, parent, isMain);
    };

    try {
      const extPath = join(REPO_ROOT, 'vscode-extension', 'extension.js');
      delete require.cache[extPath];
      const ext = require(extPath);
      assert.equal(ext.htmlEscape('<a&"b">'), '&lt;a&amp;&quot;b&quot;&gt;');
      const context = { subscriptions: [] };
      ext.activate(context);
      assert.deepEqual(registeredCommands, [
        'scopekeep.openReview',
        'scopekeep.refresh',
        'scopekeep.start',
        'scopekeep.stop'
      ]);
      ext.deactivate();
    } finally {
      Module._load = originalLoad;
    }
  });

  await t.test('6. docs/ landing page assets resolve cleanly without broken hero-archive.png', () => {
    const docsDir = join(REPO_ROOT, 'docs');
    const html = readFileSync(join(docsDir, 'index.html'), 'utf8');
    const css = readFileSync(join(docsDir, 'styles.css'), 'utf8');
    assert.ok(!html.includes('hero-archive.png'), 'docs/index.html must not reference missing hero-archive.png');
    for (const asset of ['favicon.svg', 'styles.css', 'script.js', 'hero-keeper.png', 'cta-keeper.png']) {
      assert.ok(existsSync(join(docsDir, asset)), `Missing docs asset: ${asset}`);
    }
    assert.ok(css.includes('hero-keeper.png') && css.includes('cta-keeper.png'));
  });

  await t.test('7. writeVSCodeConfig handles pre-existing 0-byte empty mcp.json files cleanly', async () => {
    const tempWs = mkdtempSync(join(tmpdir(), 'scopekeep-empty-mcp-'));
    try {
      const vscodeDir = join(tempWs, '.vscode');
      mkdirSync(vscodeDir, { recursive: true });
      writeFileSync(join(vscodeDir, 'mcp.json'), '', 'utf8');

      const { writeVSCodeConfig } = await import('../bin/init.js');
      writeVSCodeConfig('empty-mcp-project', tempWs);

      const parsed = JSON.parse(readFileSync(join(vscodeDir, 'mcp.json'), 'utf8'));
      assert.ok(parsed?.servers?.scopekeep, 'scopekeep server should be written into empty mcp.json');
    } finally {
      rmSync(tempWs, { recursive: true, force: true });
    }
  });
});

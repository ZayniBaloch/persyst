import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VALID_EDITORS } from '../bin/init.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '..');

const ALIASES = new Set(['vs-code', 'claude', 'gemini']);
const CANONICAL_CLIENTS = VALID_EDITORS.filter(e => !ALIASES.has(e));

test('#112 every VALID_EDITORS --mcp target is documented in editors.md, README.md, quickstart.md, docs.html, index.html, and script.js', () => {
  const editorsMd = readFileSync(join(REPO, 'docs', 'editors.md'), 'utf8');
  const readmeMd = readFileSync(join(REPO, 'README.md'), 'utf8');
  const quickstartMd = readFileSync(join(REPO, 'docs', 'quickstart.md'), 'utf8');
  const docsHtml = readFileSync(join(REPO, 'docs', 'docs.html'), 'utf8');
  const indexHtml = readFileSync(join(REPO, 'docs', 'index.html'), 'utf8');
  const scriptJs = readFileSync(join(REPO, 'docs', 'script.js'), 'utf8');

  for (const client of CANONICAL_CLIENTS) {
    assert.ok(editorsMd.includes(`\`${client}\``), `docs/editors.md missing --mcp target: ${client}`);
    assert.ok(readmeMd.includes(`\`${client}\``), `README.md missing --mcp target: ${client}`);
    assert.ok(quickstartMd.includes(`\`${client}\``), `docs/quickstart.md missing --mcp target: ${client}`);
    assert.ok(
      docsHtml.includes(`--mcp=${client}`),
      `docs/docs.html missing --mcp=${client} setup instructions`
    );
    assert.ok(
      indexHtml.includes(`data-qs-client="${client}"`),
      `docs/index.html missing quickstart tab data-qs-client="${client}"`
    );
    assert.ok(
      scriptJs.includes(`--mcp=${client}`),
      `docs/script.js missing quickstart snippet for --mcp=${client}`
    );
  }

  // Verify stale pre-#96 spots are fixed
  assert.equal(docsHtml.includes('>7 Clients<'), false, 'docs/docs.html must not claim 7 Clients');
  assert.ok(docsHtml.includes('data-tab="c-gemini"') && docsHtml.includes('data-tab="c-antigravity"'),
    'docs/docs.html must have separate Gemini CLI and Antigravity tabs');
  assert.ok(readmeMd.includes('.mcp.json') && readmeMd.includes('.vscode/mcp.json'),
    'README.md must mention both .mcp.json and .vscode/mcp.json for VS Code');
  assert.ok(quickstartMd.includes('editors.md#config-paths-and-approvals'),
    'docs/quickstart.md must link to per-client table in docs/editors.md');
});

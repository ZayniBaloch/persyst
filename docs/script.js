/* ScopeKeep — shared interactive controls for landing & documentation */
(() => {
  /* ------------------------------------------------------------
     1. Mobile Navigation Drawer
     ------------------------------------------------------------ */
  const menuBtn = document.getElementById('menu-toggle');
  const drawer = document.getElementById('mobile-drawer');
  if (menuBtn && drawer) {
    menuBtn.addEventListener('click', () => {
      const open = drawer.classList.toggle('open');
      menuBtn.setAttribute('aria-expanded', String(open));
    });
    drawer.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => {
        drawer.classList.remove('open');
        menuBtn.setAttribute('aria-expanded', 'false');
      });
    });
  }

  /* ------------------------------------------------------------
     2. Universal Copy-to-Clipboard for all .copy-button elements
     ------------------------------------------------------------ */
  function attachCopyHandlers(root = document) {
    root.querySelectorAll('.copy-button').forEach((btn) => {
      if (btn.dataset.copyBound) return;
      btn.dataset.copyBound = '1';
      btn.addEventListener('click', async () => {
        const targetId = btn.dataset.target;
        const codeEl = targetId
          ? document.getElementById(targetId)
          : btn.closest('.code-panel')?.querySelector('code');
        if (!codeEl) return;
        const text = codeEl.innerText.trim();
        try {
          await navigator.clipboard.writeText(text);
          const prev = btn.textContent;
          btn.textContent = 'Copied';
          btn.classList.add('copied');
          setTimeout(() => {
            btn.textContent = prev;
            btn.classList.remove('copied');
          }, 1500);
        } catch (_) {
          // Fallback selection for restricted contexts
          const range = document.createRange();
          range.selectNodeContents(codeEl);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          document.execCommand('copy');
          sel.removeAllRanges();
          btn.textContent = 'Copied';
          setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
        }
      });
    });
  }
  attachCopyHandlers();

  /* ------------------------------------------------------------
     3. Landing Page Interactive Terminal Playground
     ------------------------------------------------------------ */
  const out = document.getElementById('term-out');
  if (out) {
    const OUTPUTS = {
      init: [
        ['', '$ npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=claude-desktop', 'c-blue'],
        ['420', '\u2713 Mode: shared (global preferences + isolated project memory; add --sealed per repo)', 'c-green'],
        ['240', '\u2713 Encrypted SQLite DB ready at ~/.scopekeep/workspaces/ws_e2c760\u2026', 'c-green'],
        ['240', '\u2713 Ed25519 evidence keypair generated (mode 0600)', 'c-green'],
        ['240', '\u2713 Claude Desktop config written (pinned @zainbaluch/scopekeep@3.0.0-alpha.3, zero open ports)', 'c-green'],
        ['360', '', ''],
        ['0', 'Ready. Quit & reopen your client — it auto-spawns ScopeKeep on demand.', 'c-orange']
      ],
      save: [
        ['', '// auto-saved via MCP stdio: save_conversation_insights', 'c-dim'],
        ['320', '{', 'c-pink'],
        ['70', '  "insights": ["Decision: Frontend migrated from Vue 3 to React 19", "Preference: Always run tests before commit"],', 'c-pink'],
        ['70', '  "auto_supersede": true', 'c-pink'],
        ['160', '}', 'c-pink'],
        ['300', '', ''],
        ['0', '\u2713 Contradiction detected against project:12 (Vue 3) \u00b7 closed valid_until on project:12', 'c-orange'],
        ['160', '\u2713 Saved project:41 + global:3 \u00b7 384-dim embeddings indexed \u00b7 secrets redacted', 'c-green']
      ],
      search: [
        ['', '// tool call: search_memories("frontend framework and rate limits")', 'c-dim'],
        ['380', '[project] #41  Decision: Frontend migrated to React 19       RRF 0.94', ''],
        ['110', '[project] #19  Config: getUserById rate-limited to 60/min    RRF 0.88', ''],
        ['110', '[global]  #3   Preference: Always run tests before commit    RRF 0.72', ''],
        ['320', '', ''],
        ['0', '\u2713 Attestation a-9f3e\u2026 signed (Ed25519) \u00b7 mode: shared \u00b7 SHA-256 chain verified', 'c-green']
      ],
      status: [
        ['', '$ npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 status', 'c-blue'],
        ['320', 'ScopeKeep 3.0.0-alpha.3', ''],
        ['120', 'Mode:         shared (default (shared))', 'c-green'],
        ['120', 'Workspace ID: ws_e2c760b2deaedbf0eb51', ''],
        ['120', 'Database:     ~/.scopekeep/workspaces/ws_e2c760b2deaedbf0eb51/scopekeep.db', ''],
        ['120', 'Global DB:    ~/.scopekeep/global/scopekeep-global.db (3 active, 0 archived)', 'c-green'],
        ['120', 'Embeddings:   lightweight (default; opt in: npm install @huggingface/transformers)', ''],
        ['120', 'HTTP gateway: off (stdio on-demand mode)', 'c-orange']
      ],
      verify: [
        ['', '// tool call: verify_attestation("a-9f3e\u2026")', 'c-dim'],
        ['420', '{', 'c-pink'],
        ['70', '  "valid": true,', 'c-pink'],
        ['70', '  "signature": "ed25519 \u2713",', 'c-pink'],
        ['70', '  "hash_chain": "\u2713 linked to previous entry",', 'c-pink'],
        ['70', '  "query": "<sha256-hashed>", "memories_returned": [41, 19]', 'c-pink'],
        ['140', '}', 'c-pink'],
        ['300', '', ''],
        ['0', 'Evidence holds: exact context returned, timestamp, and agent ID.', 'c-orange']
      ]
    };

    let token = 0;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const presets = document.querySelectorAll('.preset');

    async function play(cmd) {
      if (!OUTPUTS[cmd]) return;
      presets.forEach((b) => b.classList.toggle('active', b.dataset.cmd === cmd));
      const my = ++token;
      out.textContent = '';
      out.classList.add('cursor-blink');
      for (const [delay, text, cls] of OUTPUTS[cmd]) {
        if (my !== token) return;
        if (delay) await sleep(delay);
        if (my !== token) return;
        if (!text) {
          out.appendChild(document.createElement('br'));
          continue;
        }
        const line = document.createElement('span');
        if (cls) line.className = cls;
        line.textContent = text + '\n';
        out.appendChild(line);
      }
    }

    presets.forEach((b) => b.addEventListener('click', () => play(b.dataset.cmd)));
    play('init');
  }

  /* ------------------------------------------------------------
     4. Landing Page Interactive Quick-Start Switcher (Client + OS)
     ------------------------------------------------------------ */
  const qsCode = document.getElementById('install-snippet');
  const qsLabel = document.getElementById('qs-panel-label');
  const qsNote = document.getElementById('qs-note');
  if (qsCode) {
    let activeClient = 'claude-desktop';
    let activeOs = 'unix';

    const SNIPPETS = {
      'claude-desktop': {
        label: 'CLAUDE DESKTOP (STDIO)',
        unix: `# Inside your project folder (Node.js >= 20.19 LTS):
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=claude-desktop
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 status

# Optional: opt a client/confidential repo into sealed mode:
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=claude-desktop --sealed`,
        win: `# Inside your project folder (PowerShell, Node.js 20/22 LTS):
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=claude-desktop
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 status

# Optional: opt a client/confidential repo into sealed mode:
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=claude-desktop --sealed`,
        noteUnix: 'Writes <code>~/.config/Claude/claude_desktop_config.json</code> (Linux) or <code>~/Library/Application Support/Claude/claude_desktop_config.json</code> (macOS). Claude auto-spawns pinned <code>@zainbaluch/scopekeep@3.0.0-alpha.3</code> over stdio when opened.',
        noteWin: 'Writes <code>%APPDATA%\\Claude\\claude_desktop_config.json</code>. Quit Claude completely from the system tray and reopen.'
      },
      vscode: {
        label: 'VS CODE (.mcp.json + .vscode/mcp.json)',
        unix: `# Inside your project folder:
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=vscode
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 status

# Optional: opt into sealed mode (project-only, no global layer):
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=vscode --sealed`,
        win: `# Inside your project folder (PowerShell):
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=vscode
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 status

# Optional: opt into sealed mode (project-only, no global layer):
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=vscode --sealed`,
        noteUnix: 'Creates both workspace <code>.mcp.json</code> (Copilot native <code>mcpServers</code>) and legacy <code>.vscode/mcp.json</code> (<code>servers</code>) bound to <code>${workspaceFolder}</code>. VS Code prompts you to trust the local server once before starting.',
        noteWin: 'Creates both workspace <code>.mcp.json</code> and legacy <code>.vscode\\mcp.json</code> bound to <code>${workspaceFolder}</code>. Works identically on Windows without any daemon.'
      },
      cursor: {
        label: 'CURSOR (~/.cursor/mcp.json)',
        unix: `# Auto-configure Cursor MCP + project rules (.cursor/rules/scopekeep.mdc)
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=cursor
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 status`,
        win: `# Auto-configure Cursor MCP + project rules (.cursor/rules/scopekeep.mdc)
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=cursor
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 status`,
        noteUnix: 'Registers pinned <code>@zainbaluch/scopekeep@3.0.0-alpha.3</code> in <code>~/.cursor/mcp.json</code> and creates <code>.cursor/rules/scopekeep.mdc</code> with <code>alwaysApply: true</code>.',
        noteWin: 'Registers pinned <code>@zainbaluch/scopekeep@3.0.0-alpha.3</code> in <code>%USERPROFILE%\\.cursor\\mcp.json</code> and creates <code>.cursor\\rules\\scopekeep.mdc</code>.'
      },
      antigravity: {
        label: 'ANTIGRAVITY',
        unix: `# Configure Antigravity MCP & workspace AGENTS.md
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=antigravity
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor && npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 status`,
        win: `# Configure Antigravity MCP & workspace AGENTS.md
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=antigravity
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor; npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 status`,
        noteUnix: 'Writes <code>~/.gemini/config/mcp_config.json</code> and injects live context into <code>.agents/AGENTS.md</code>. Spawns on-demand over stdio.',
        noteWin: 'Writes <code>%USERPROFILE%\\.gemini\\config\\mcp_config.json</code> and injects live context into <code>.agents\\AGENTS.md</code>.'
      },
      opencode: {
        label: 'OPENCODE (opencode.json)',
        unix: `# Add opencode.json to your project root:
cat <<'EOF' > opencode.json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "scopekeep": {
      "type": "local",
      "command": ["npx", "-y", "@zainbaluch/scopekeep@3.0.0-alpha.3"]
    }
  }
}
EOF`,
        win: `# Save as opencode.json in your project root:
@'
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "scopekeep": {
      "type": "local",
      "command": ["npx", "-y", "@zainbaluch/scopekeep@3.0.0-alpha.3"]
    }
  }
}
'@ | Set-Content opencode.json`,
        noteUnix: 'OpenCode launches pinned <code>@zainbaluch/scopekeep@3.0.0-alpha.3</code> as a local stdio process on startup and closes it automatically when you exit OpenCode.',
        noteWin: 'For a local source checkout, replace <code>["npx", "-y", "@zainbaluch/scopekeep@3.0.0-alpha.3"]</code> with <code>["node", "C:/path/to/persyst/index.js"]</code>.'
      },
      'claude-code': {
        label: 'CLAUDE CODE (~/.claude.json)',
        unix: `# Register MCP server in ~/.claude.json + install SessionStart compaction hooks
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=claude-code
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 setup
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        win: `# Register MCP server in %USERPROFILE%\\.claude.json + install hooks
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=claude-code
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 setup
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        noteUnix: 'Registers ScopeKeep in <code>~/.claude.json</code> and installs Claude Code hooks (including post-compaction <code>SessionStart</code> re-injection) via <code>setup</code>.',
        noteWin: 'Registers ScopeKeep in <code>%USERPROFILE%\\.claude.json</code> and installs hooks via <code>setup</code>.'
      },
      codex: {
        label: 'CODEX CLI (~/.codex/config.toml)',
        unix: `# Add [mcp_servers.scopekeep] to ~/.codex/config.toml (preserves existing TOML)
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=codex
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        win: `# Add [mcp_servers.scopekeep] to %USERPROFILE%\\.codex\\config.toml
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=codex
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        noteUnix: 'Appends or updates <code>[mcp_servers.scopekeep]</code> in <code>~/.codex/config.toml</code> without clobbering existing tables or comments. Restart Codex and trust the project when prompted.',
        noteWin: 'Updates <code>%USERPROFILE%\\.codex\\config.toml</code> cleanly without modifying other TOML tables.'
      },
      windsurf: {
        label: 'WINDSURF (~/.codeium/windsurf/mcp_config.json)',
        unix: `# Configure Windsurf / Devin Local MCP
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=windsurf
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        win: `# Configure Windsurf / Devin Local MCP
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=windsurf
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        noteUnix: 'Writes <code>~/.codeium/windsurf/mcp_config.json</code>. Open Cascade MCP settings and refresh/enable <strong>scopekeep</strong>.',
        noteWin: 'Writes <code>%USERPROFILE%\\.codeium\\windsurf\\mcp_config.json</code>. Refresh Cascade MCP settings to enable <strong>scopekeep</strong>.'
      },
      'gemini-cli': {
        label: 'GEMINI CLI (~/.gemini/settings.json)',
        unix: `# Configure Gemini CLI MCP (alias: --mcp=gemini)
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=gemini-cli
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        win: `# Configure Gemini CLI MCP (alias: --mcp=gemini)
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=gemini-cli
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        noteUnix: 'Writes <code>~/.gemini/settings.json</code> (<code>mcpServers.scopekeep</code>). Run <code>/mcp</code> inside Gemini CLI to confirm.',
        noteWin: 'Writes <code>%USERPROFILE%\\.gemini\\settings.json</code>. Run <code>/mcp</code> inside Gemini CLI to confirm.'
      },
      continue: {
        label: 'CONTINUE (.continue/mcpServers/scopekeep.yaml)',
        unix: `# Write workspace YAML MCP config (and update legacy ~/.continue/config.json if present)
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=continue
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        win: `# Write workspace YAML MCP config for Continue
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=continue
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        noteUnix: 'Writes <code>.continue/mcpServers/scopekeep.yaml</code> and updates legacy <code>~/.continue/config.json</code> if present.',
        noteWin: 'Writes <code>.continue\\mcpServers\\scopekeep.yaml</code> in your workspace root.'
      },
      zed: {
        label: 'ZED (~/.config/zed/settings.json)',
        unix: `# Merge context_servers.scopekeep into Zed JSONC settings (comments preserved)
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=zed
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        win: `# Merge context_servers.scopekeep into Zed settings.json
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=zed
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        noteUnix: 'Merges <code>context_servers.scopekeep</code> into <code>~/.config/zed/settings.json</code> while preserving JSONC comments. Confirm under <strong>Settings &rarr; AI &rarr; MCP Servers</strong>.',
        noteWin: 'Merges <code>context_servers.scopekeep</code> into Zed settings while preserving JSONC comments.'
      },
      cline: {
        label: 'CLINE (cline_mcp_settings.json)',
        unix: `# Configure Cline MCP settings
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=cline
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        win: `# Configure Cline MCP settings
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=cline
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        noteUnix: 'Writes <code>~/.cline/data/settings/cline_mcp_settings.json</code> (or <code>CLINE_MCP_SETTINGS_PATH</code> / VS Code globalStorage). Reload VS Code and approve in a new Cline task.',
        noteWin: 'Writes Cline MCP settings (or <code>CLINE_MCP_SETTINGS_PATH</code>). Reload VS Code and approve in Cline.'
      },
      roo: {
        label: 'ROO CODE (mcp_settings.json)',
        unix: `# Configure Roo Code MCP settings
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=roo
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        win: `# Configure Roo Code MCP settings
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=roo
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        noteUnix: 'Writes VS Code <code>globalStorage/rooveterinaryinc.roo-cline/settings/mcp_settings.json</code> (or <code>ROO_MCP_SETTINGS_PATH</code>). Reload VS Code and approve in Roo Code.',
        noteWin: 'Writes <code>%APPDATA%\\Code\\User\\globalStorage\\rooveterinaryinc.roo-cline\\settings\\mcp_settings.json</code>. Reload VS Code and approve in Roo Code.'
      },
      aider: {
        label: 'AIDER (~/.aider.conf.yml)',
        unix: `# Configure Aider MCP entry (or launch with \`scopekeep aider\`)
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=aider
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        win: `# Configure Aider MCP entry
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=aider
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor`,
        noteUnix: 'Writes the <code>mcp:</code> entry in <code>~/.aider.conf.yml</code>. Restart Aider to connect.',
        noteWin: 'Writes the <code>mcp:</code> entry in <code>%USERPROFILE%\\.aider.conf.yml</code>. Restart Aider to connect.'
      }
    };

    function renderQuickStart() {
      const item = SNIPPETS[activeClient] || SNIPPETS['claude-desktop'];
      qsCode.textContent = activeOs === 'win' ? item.win : item.unix;
      if (qsLabel) qsLabel.textContent = `${item.label} · ${activeOs === 'win' ? 'WINDOWS' : 'LINUX / MACOS'}`;
      if (qsNote) qsNote.innerHTML = activeOs === 'win' ? item.noteWin : item.noteUnix;
      document.querySelectorAll('[data-qs-client]').forEach((b) =>
        b.classList.toggle('active', b.dataset.qsClient === activeClient)
      );
      document.querySelectorAll('[data-qs-os]').forEach((b) =>
        b.classList.toggle('active', b.dataset.qsOs === activeOs)
      );
    }

    document.querySelectorAll('[data-qs-client]').forEach((b) =>
      b.addEventListener('click', () => {
        activeClient = b.dataset.qsClient;
        renderQuickStart();
      })
    );
    document.querySelectorAll('[data-qs-os]').forEach((b) =>
      b.addEventListener('click', () => {
        activeOs = b.dataset.qsOs;
        renderQuickStart();
      })
    );
    renderQuickStart();
  }

  /* ------------------------------------------------------------
     5. Generic Tab Groups (used heavily in docs.html)
     ------------------------------------------------------------ */
  document.querySelectorAll('[data-tab-group]').forEach((group) => {
    const buttons = group.querySelectorAll('[data-tab]');
    const panels = group.querySelectorAll('[data-tab-panel]');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        buttons.forEach((b) => b.classList.toggle('active', b === btn));
        panels.forEach((p) => p.classList.toggle('active', p.dataset.tabPanel === target));
      });
    });
  });

  /* ------------------------------------------------------------
     6. Docs Page: Live Search Filter, Mobile TOC & Scroll-Spy
     ------------------------------------------------------------ */
  const searchInput = document.getElementById('docs-search');
  const searchStatus = document.getElementById('docs-search-status');
  const docSections = Array.from(document.querySelectorAll('.doc-section'));
  const tocLinks = Array.from(document.querySelectorAll('.toc-link'));

  if (searchInput && docSections.length) {
    // Press '/' anywhere outside inputs to jump to docs search
    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        searchInput.focus();
      }
    });

    searchInput.addEventListener('input', () => {
      const q = searchInput.value.trim().toLowerCase();
      if (!q) {
        docSections.forEach((sec) => sec.classList.remove('is-hidden'));
        tocLinks.forEach((a) => (a.style.display = ''));
        if (searchStatus) searchStatus.textContent = '';
        return;
      }

      const terms = q.split(/\s+/).filter(Boolean);
      let shown = 0;
      const visibleIds = new Set();

      docSections.forEach((sec) => {
        const haystack = (sec.dataset.keywords + ' ' + sec.innerText).toLowerCase();
        const match = terms.every((t) => haystack.includes(t));
        sec.classList.toggle('is-hidden', !match);
        if (match) {
          shown++;
          if (sec.id) visibleIds.add(sec.id);
        }
      });

      tocLinks.forEach((a) => {
        const id = (a.getAttribute('href') || '').replace('#', '');
        a.style.display = visibleIds.has(id) ? '' : 'none';
      });

      if (searchStatus) {
        searchStatus.textContent = shown === 0
          ? 'No sections match that query.'
          : `Showing ${shown} of ${docSections.length} sections`;
      }
    });
  }

  // Mobile TOC collapse button
  const mobileTocBtn = document.getElementById('mobile-toc-btn');
  const tocCollapse = document.getElementById('toc-collapse');
  if (mobileTocBtn && tocCollapse) {
    mobileTocBtn.addEventListener('click', () => {
      const open = tocCollapse.classList.toggle('open');
      mobileTocBtn.setAttribute('aria-expanded', String(open));
      mobileTocBtn.querySelector('span:last-child').textContent = open ? 'Hide' : 'Show';
    });
    tocLinks.forEach((link) => {
      link.addEventListener('click', () => {
        tocCollapse.classList.remove('open');
        mobileTocBtn.setAttribute('aria-expanded', 'false');
        mobileTocBtn.querySelector('span:last-child').textContent = 'Show';
      });
    });
  }

  // Scroll-spy for Docs TOC
  if (tocLinks.length && docSections.length && 'IntersectionObserver' in window) {
    const linkById = new Map();
    tocLinks.forEach((a) => {
      const id = (a.getAttribute('href') || '').replace('#', '');
      if (id) linkById.set(id, a);
    });

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (!visible.length) return;
        const activeId = visible[0].target.id;
        tocLinks.forEach((a) => a.classList.remove('active'));
        const activeLink = linkById.get(activeId);
        if (activeLink) activeLink.classList.add('active');
      },
      { rootMargin: '-88px 0px -65% 0px', threshold: 0.01 }
    );
    docSections.forEach((sec) => observer.observe(sec));
  }
})();

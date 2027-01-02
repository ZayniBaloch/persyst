# Editor setup

`scopekeep init` writes a pinned `@zainbaluch/scopekeep@3.0.0-alpha.5` server entry using the absolute Node.js binary that ran `init`. Existing config files are backed up before modification and invalid existing files are left unchanged.

Run from the repository root:

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --mcp=<editor>
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --minimal --mcp=<editor>
```

`--minimal` writes only the selected client config (plus `--sealed`/`--shared` state when requested). It skips rule files, hooks, and ingestion.

Valid `--mcp` values: `vscode`, `cursor`, `aider`, `claude-code`, `claude-desktop`, `continue`, `gemini-cli`, `antigravity`, `codex`, `windsurf`, `zed`, `cline`, `roo`, `opencode`. `gemini` aliases `gemini-cli`; `claude` aliases `claude-desktop`; `vs-code` aliases `vscode`.

## Config paths and approvals

| Client (`--mcp=`) | Config written | Approval / trust step |
| --- | --- | --- |
| VS Code / Copilot (`vscode`) | Workspace `.mcp.json` (`mcpServers`) and legacy `.vscode/mcp.json` (`servers`) with `SCOPEKEEP_WORKSPACE_ROOT=${workspaceFolder}` | Trust the local MCP server when prompted, or use **MCP: List Servers** to start it. |
| Cursor app + CLI (`cursor`) | `~/.cursor/mcp.json` (`mcpServers.scopekeep`) | CLI: `cursor-agent mcp enable scopekeep` then `cursor-agent mcp list`. App: enable **scopekeep** under MCP settings. |
| Claude Code (`claude-code`) | `~/.claude.json` (`mcpServers.scopekeep`) | Restart Claude Code and approve the **scopekeep** server if prompted. Run `scopekeep setup` for the compaction hook. |
| Claude Desktop (`claude-desktop`) | Linux `~/.config/Claude/claude_desktop_config.json`; macOS `~/Library/Application Support/Claude/claude_desktop_config.json`; Windows `%APPDATA%\Claude\claude_desktop_config.json` | Restart Claude Desktop and confirm **scopekeep** is listed. |
| Codex CLI (`codex`) | `~/.codex/config.toml` (`[mcp_servers.scopekeep]`, preserving existing TOML) | Restart Codex and mark this project as trusted when prompted. |
| Windsurf / Devin Local (`windsurf`) | `~/.codeium/windsurf/mcp_config.json` (`mcpServers.scopekeep`) | Open Cascade MCP settings and refresh/enable **scopekeep**. |
| Gemini CLI (`gemini-cli`, alias `gemini`) | `~/.gemini/settings.json` (`mcpServers.scopekeep`) | In Gemini CLI run `/mcp` to confirm the server, or set `trust: true` for its tools. |
| Google Antigravity (`antigravity`) | `~/.gemini/config/mcp_config.json` (`mcpServers.scopekeep`) | If Antigravity is in Restricted Mode, trust this workspace or allow MCP servers before starting **scopekeep**. |
| Continue (`continue`) | Workspace `.continue/mcpServers/scopekeep.yaml` (YAML); legacy `~/.continue/config.json` is also updated when present | In Continue Agent mode, approve **scopekeep** under MCP settings if prompted. |
| Zed (`zed`) | `~/.config/zed/settings.json` (`context_servers.scopekeep`, JSONC comments preserved) | Open **Settings → AI → MCP Servers** and confirm **scopekeep** is active. |
| Cline (`cline`) | `~/.cline/data/settings/cline_mcp_settings.json` (or `CLINE_MCP_SETTINGS_PATH`, or VS Code `globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json`) | Reload VS Code, start a new Cline task, and approve **scopekeep** if prompted. |
| Roo Code (`roo`) | VS Code `globalStorage/rooveterinaryinc.roo-cline/settings/mcp_settings.json` (or `ROO_MCP_SETTINGS_PATH`) | Reload VS Code, start a new Roo Code task, and approve **scopekeep** if prompted. |
| Aider (`aider`) | `~/.aider.conf.yml` (`mcp:` entry) | Restart Aider and confirm the **scopekeep** MCP server is connected. |
| OpenCode (`opencode`) | Workspace `opencode.json` (`mcp.scopekeep`, `type: "local"`) | Run `opencode mcp list` in the repo to confirm **scopekeep** is connected. |

## VS Code

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --mcp=vscode
```

Writes both the native Copilot workspace `.mcp.json` (`mcpServers.scopekeep`) and the backwards-compatible `.vscode/mcp.json` (`servers.scopekeep`), both using `SCOPEKEEP_WORKSPACE_ROOT=${workspaceFolder}`. VS Code asks you to trust the server before the first start. `doctor` inspects `.mcp.json` first and falls back to `.vscode/mcp.json`.

## Cursor (App and Cursor CLI `cursor-agent`)

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --mcp=cursor
```

Writes `~/.cursor/mcp.json` (`mcpServers.scopekeep`) using the absolute Node/`npx` path that ran `init` so Cursor's bundled Node runtime cannot cause a native SQLite ABI mismatch. `scopekeep init` auto-detects both the Cursor app and Cursor CLI (`cursor-agent` on `PATH`, `~/.local/share/cursor-agent`, `/opt/cursor-agent`, or `~/.cursor/agent-cli-state.json`).

After `init`, approve the server once:

```bash
# Cursor CLI:
cursor-agent mcp enable scopekeep
cursor-agent mcp list
```

In the Cursor desktop app, enable `scopekeep` under MCP settings. `scopekeep doctor` checks `cursor-agent mcp list` when available and reports whether `scopekeep` is `ready` or `needs approval`.

## Claude Code

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --mcp=claude-code
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 setup
```

`init` writes `~/.claude.json`. `setup` registers the SessionStart hook used for compaction re-injection. When `CLAUDE_PROJECT_DIR` is set, ScopeKeep uses it to resolve the workspace root if a global config still has an unexpanded template.

## Claude Desktop

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --mcp=claude-desktop
```

Config path:

- Linux: `~/.config/Claude/claude_desktop_config.json`
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

## Codex CLI

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --mcp=codex
```

Adds or updates only the `[mcp_servers.scopekeep]` table in `~/.codex/config.toml`. Existing TOML, comments, and other `[mcp_servers.*]` tables are preserved. Invalid TOML is never overwritten.

## Windsurf / Devin Local

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --mcp=windsurf
```

Writes `~/.codeium/windsurf/mcp_config.json` (`mcpServers.scopekeep`).

## Gemini CLI

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --mcp=gemini-cli
# Backwards-compatible alias:
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --mcp=gemini
```

Writes `~/.gemini/settings.json` (`mcpServers.scopekeep`). Confirm the server with `/mcp` in Gemini CLI if it is not trusted automatically.

## Google Antigravity

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --mcp=antigravity
```

Writes `~/.gemini/config/mcp_config.json` (`mcpServers.scopekeep`). If Antigravity is in Restricted Mode, trust the workspace or allow MCP servers.

## Continue

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --mcp=continue
```

Writes `.continue/mcpServers/scopekeep.yaml` (YAML) in the workspace. If a legacy `~/.continue/config.json` exists, its `mcpServers` list is also updated.

## Zed

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --mcp=zed
```

Merges `context_servers.scopekeep` into `~/.config/zed/settings.json`. Existing settings and JSONC comments are preserved; invalid JSON/JSONC is left unchanged.

## Cline and Roo Code

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --mcp=cline
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --mcp=roo
```

Cline uses `~/.cline/data/settings/cline_mcp_settings.json` when present or by default, otherwise VS Code `globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json` when that extension is installed. `CLINE_MCP_SETTINGS_PATH` overrides the path. Roo Code writes `globalStorage/rooveterinaryinc.roo-cline/settings/mcp_settings.json`; `ROO_MCP_SETTINGS_PATH` overrides the path.

## Aider

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --mcp=aider
```

Appends a ScopeKeep MCP block to `~/.aider.conf.yml`. Invalid YAML is left unchanged.

## OpenCode

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 init --mcp=opencode
```

Writes or merges `mcp.scopekeep` (`type: "local"`, absolute Node + pinned `@zainbaluch/scopekeep@3.0.0-alpha.5` command array, and `environment`) into `opencode.json` in the workspace root. Existing top-level keys and sibling `mcp` entries are preserved; invalid JSON is left unchanged. Verify with `opencode mcp list`.

## After setup

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.5 doctor
```

A missing editor config is a warning. A present but invalid config is a blocking failure. `doctor` also warns when a GUI client config uses bare `node` or `npx`, which may not resolve under a graphical app's minimal `PATH`.

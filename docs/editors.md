# Editor setup

`scopekeep init` writes a pinned `@zainbaluch/scopekeep@3.0.0-alpha.3` server entry. Existing files are backed up before modification.

Run from the repository root:

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=<editor>
```

Valid `--mcp` values: `vscode`, `cursor`, `aider`, `claude-code`, `claude-desktop`, `continue`, `gemini`.

## VS Code

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=vscode
```

Writes `.vscode/mcp.json` with `SCOPEKEEP_WORKSPACE_ROOT=${workspaceFolder}`. VS Code asks you to trust the server before the first start.

## Cursor

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=cursor
```

Writes `~/.cursor/mcp.json` (`mcpServers.scopekeep`).

## Claude Code

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=claude-code
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 setup
```

`init` writes `~/.claude.json`. `setup` registers the SessionStart hook used for compaction re-injection.

## Claude Desktop

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=claude-desktop
```

Config path:

- Linux: `~/.config/Claude/claude_desktop_config.json`
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

## Continue

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=continue
```

Writes `~/.continue/config.json`.

## Gemini / Antigravity

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=gemini
```

Writes `~/.gemini/config/mcp_config.json`.

## Aider

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=aider
```

Appends a ScopeKeep MCP block to `~/.aider.conf.yml`.

## After setup

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor
```

> **Note:** The expanded editor-config and MCP startup checks in `doctor` require the next release (`3.0.0-alpha.4`) or a `master` checkout (`git clone https://github.com/ZayniBaloch/persyst.git && cd persyst && npm install && node index.js doctor`).

A missing editor config is a warning. A present but invalid config is a blocking failure.

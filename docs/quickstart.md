# Quickstart

> **Note (`master` vs. published `3.0.0-alpha.3`):** The 8-tool `core` default, `--profile`, expanded `doctor` (auto-run by `init`), and `doctor --json` require the next release (`3.0.0-alpha.4`) or a `master` checkout. Published `@zainbaluch/scopekeep@3.0.0-alpha.3` exposes all 23 tools by default and runs the 8-check `doctor`. To run `master` today:
> ```bash
> git clone https://github.com/ZayniBaloch/persyst.git && cd persyst && npm install
> node index.js init && node index.js doctor --json
> ```

This path needs no global install and no extra flags beyond the editor you use.

## 1. Open a git repository

```bash
cd /path/to/your/repo
```

## 2. Initialize ScopeKeep

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init
```

`init` auto-detects editors, writes MCP config, installs the git post-commit hook, and then runs `scopekeep doctor`.

To configure one editor explicitly:

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=vscode
```

Valid `--mcp` values: `vscode`, `cursor`, `aider`, `claude-code`, `claude-desktop`, `continue`, `gemini-cli`, `antigravity`, `codex`, `windsurf`, `zed`, `cline`, `roo` (aliases: `vs-code`, `claude`, `gemini`). See the [per-client config paths and approval steps in docs/editors.md](editors.md#config-paths-and-approvals).

Preview without writing files:

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --dry-run
```

## 3. Confirm the install

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 status
```

On a Linux checkout with Node.js 22.24.0, `init --mcp=vscode --minimal` plus `doctor` finished in 3 seconds.

## 4. Start the MCP server from your editor

Restart the editor and start the ScopeKeep MCP server. In Cursor CLI, run `cursor-agent mcp enable scopekeep` to approve the server. The default tool profile is `core` (8 tools). See [profiles.md](profiles.md) to opt into `full`.

If a client cannot see the server, run `doctor` and follow the printed `fix:` line. Every doctor failure is listed in [troubleshooting.md](troubleshooting.md).

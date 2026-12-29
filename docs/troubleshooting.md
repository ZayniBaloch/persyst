# Troubleshooting

> **Note (`master` vs. published `3.0.0-alpha.3`):** The expanded preflight checks below (npm, git, data-dir write, Native SQLite, all editor configs, MCP startup) and `doctor --json` require the next release (`3.0.0-alpha.4`) or a `master` checkout. Published `@zainbaluch/scopekeep@3.0.0-alpha.3` runs the original 8 checks and prints human-readable output even with `--json`. To run the expanded doctor from `master` today:
> ```bash
> git clone https://github.com/ZayniBaloch/persyst.git && cd persyst && npm install
> node index.js doctor --json
> ```

Run:

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor
```

Doctor prints `PASS`, `WARN`, or `FAIL`. Blocking `FAIL` rows exit with status `1` and include a `fix:` line. `--json` prints the same checks as JSON.

Warnings do not fail doctor. Failures do.

## Blocking checks

| Check | Typical failure | Fix |
| --- | --- | --- |
| Node.js | Version is below `>=20.19.0` | Install Node.js `>=20.19.0` from https://nodejs.org and re-run doctor. |
| npm | `npm` is missing or not on `PATH` | Install npm with Node.js, ensure `npm` is on `PATH`, then re-run doctor. |
| git | `git` is missing or not on `PATH` | Install Git from https://git-scm.com and ensure `git` is on `PATH`. |
| Data dir write | `~/.scopekeep` (or `SCOPEKEEP_DIR`) is not writable | Fix permissions on the data directory or set `SCOPEKEEP_DIR` to a writable path. |
| SQLite driver | Active SQLite driver (`sqlite-wasm-cipher` by default, or `better-sqlite3-multiple-ciphers` if `SCOPEKEEP_SQLITE_DRIVER=native`) failed to load | Unset `SCOPEKEEP_SQLITE_DRIVER` to use the default ABI-independent `sqlite-wasm-cipher` driver, or run `npm rebuild better-sqlite3-multiple-ciphers`. |
| Memory mode | Workspace mode or global DB could not be read | Re-run with `SCOPEKEEP_DEBUG=1` and fix the reported database error. |
| Workspace access | Workspace root is not readable and writable | Grant read/write access, or set `SCOPEKEEP_WORKSPACE_ROOT` to a writable path. |
| SQLite integrity | Database could not be opened or `quick_check` failed | Fix the native addon / encryption error printed by doctor, then re-run. |
| VS Code MCP | `.mcp.json` or `.vscode/mcp.json` exists but is invalid, unpinned, or missing the server | Re-run `scopekeep init --mcp=vscode` after fixing or removing the broken file. |
| Cursor MCP | `~/.cursor/mcp.json` exists but is invalid JSON | Re-run `scopekeep init --mcp=cursor` after fixing the file. |
| Claude Code MCP | `~/.claude.json` exists but is invalid JSON | Re-run `scopekeep init --mcp=claude-code` after fixing the file. |
| Claude Desktop | Claude Desktop config exists but is invalid JSON | Re-run `scopekeep init --mcp=claude-desktop` after fixing the file. |
| Continue MCP | `.continue/mcpServers/scopekeep.yaml` is invalid YAML, or legacy `~/.continue/config.json` is invalid JSON | Re-run `scopekeep init --mcp=continue` after fixing the file. |
| Gemini MCP | `~/.gemini/settings.json` exists but is invalid JSON | Re-run `scopekeep init --mcp=gemini-cli` after fixing the file. |
| Antigravity MCP | `~/.gemini/config/mcp_config.json` exists but is invalid JSON | Re-run `scopekeep init --mcp=antigravity` after fixing the file. |
| Codex MCP | `~/.codex/config.toml` exists but is invalid TOML | Re-run `scopekeep init --mcp=codex` after fixing the file. |
| Windsurf MCP | Windsurf `mcp_config.json` exists but is invalid JSON | Re-run `scopekeep init --mcp=windsurf` after fixing the file. |
| Zed MCP | `~/.config/zed/settings.json` exists but is invalid JSON/JSONC | Re-run `scopekeep init --mcp=zed` after fixing the file. |
| Cline MCP | Cline `cline_mcp_settings.json` exists but is invalid JSON | Re-run `scopekeep init --mcp=cline` after fixing the file. |
| Roo MCP | Roo Code `mcp_settings.json` exists but is invalid JSON | Re-run `scopekeep init --mcp=roo` after fixing the file. |
| Aider MCP | `~/.aider.conf.yml` exists but is invalid YAML or cannot be read | Re-run `scopekeep init --mcp=aider` after fixing the file. |
| MCP server startup | stdio `initialize` / `tools/list` failed or timed out | Run `scopekeep --help` and `node index.js` from the package, then fix Node/native SQLite errors shown on stderr. |
| Doctor | Unexpected exception while collecting checks | Re-run with `SCOPEKEEP_DEBUG=1` or `--debug` for details. |

## Warnings

| Check | Meaning | Fix |
| --- | --- | --- |
| SQLite driver | Native rollback driver (`SCOPEKEEP_SQLITE_DRIVER=native`) failed, but `node:sqlite` fallback is available for unencrypted databases | Unset `SCOPEKEEP_SQLITE_DRIVER` to use the default ABI-independent `sqlite-wasm-cipher` driver, or rebuild the native addon. |
| Vector backend | Active vector search engine (`js-blob` by default on WASM; optional `sqlite-vec` on native rollback) | No action needed for `js-blob` (portable pure-JS vector search). |
| Database encryption | Encryption is disabled by configuration or native-addon fallback | Enable the native SQLCipher addon, or leave encryption off only if you set `SCOPEKEEP_DISABLE_DB_ENCRYPTION=1` on purpose. |
| Editors detected | Informational list of editors found on this machine | Run `scopekeep init --mcp=<editor>` for the editor you use. |
| VS Code MCP | Config not found | Run `scopekeep init --mcp=vscode`. |
| Cursor MCP | Config not found, or `cursor-agent` lists `scopekeep` as `needs approval` | Run `scopekeep init --mcp=cursor`, then `cursor-agent mcp enable scopekeep` (or enable it in Cursor MCP settings). |
| Editor Node ABI | A configured editor launches a Node.js binary that is missing or incompatible with the active SQLite driver | Re-run `scopekeep init` with the desired Node.js (to pin its absolute path). |
| Editor launch config | A configured client (including Claude Desktop, Cursor, Windsurf, Zed, and Antigravity) uses bare `npx`/`node`, a Windows `.cmd` wrapper, or an unexpanded `${workspaceFolder}` in a global config | Re-run `scopekeep init` so configs use an absolute Node.js binary and concrete workspace paths for global configs. |
| Claude Code MCP | Config not found | Run `scopekeep init --mcp=claude-code` if you use Claude Code. |
| Claude Desktop | Config not found | Run `scopekeep init --mcp=claude-desktop` if you use Claude Desktop. |
| Continue MCP | Config not found | Run `scopekeep init --mcp=continue` if you use Continue. |
| Gemini MCP | Config not found | Run `scopekeep init --mcp=gemini-cli` if you use Gemini CLI. |
| Antigravity MCP | Config not found | Run `scopekeep init --mcp=antigravity` if you use Antigravity. |
| Codex MCP | Config not found | Run `scopekeep init --mcp=codex` if you use Codex CLI. |
| Windsurf MCP | Config not found | Run `scopekeep init --mcp=windsurf` if you use Windsurf. |
| Zed MCP | Config not found | Run `scopekeep init --mcp=zed` if you use Zed. |
| Cline MCP | Config not found | Run `scopekeep init --mcp=cline` if you use Cline. |
| Roo MCP | Config not found | Run `scopekeep init --mcp=roo` if you use Roo Code. |
| Aider MCP | Config not found | Run `scopekeep init --mcp=aider` if you use Aider. |
| Portable boundary | VS Code config does not use `${workspaceFolder}` | Re-run `scopekeep init --mcp=vscode`. |
| Claude compaction | SessionStart hook is missing or does not cover `compact` | Run `scopekeep setup`. |
| Git post-commit hook | Git repo has no ScopeKeep `post-commit` hook | Re-run `scopekeep init` without `--no-hook`. |
| Transcript capture | Capture is explicitly enabled | Leave capture off unless you opted in with `SCOPEKEEP_CAPTURE_ENABLED=1`. |

## Tools show up in editor, but every memory call fails (Node ABI mismatch)

Some editors (such as Cursor / `cursor-agent` or VS Code) ship their own bundled Node.js binary. If ScopeKeep was installed with your system Node (e.g. Node 26, ABI 147) and the editor launches bare `node` or `npx` using its bundled Node (e.g. Node 24, ABI 137), `better-sqlite3-multiple-ciphers` will fail to load with `NODE_MODULE_VERSION` / `ERR_DLOPEN_FAILED`.

ScopeKeep prevents silent broken connections by failing at MCP server startup with the running Node path, ABI versions, and fix commands, and `scopekeep init` pins the absolute Node / `npx` path in editor configs. To fix an existing setup:

1. Run `scopekeep doctor` and check the `Editor Node ABI` row.
2. Re-run `scopekeep init` with the Node.js version you want editors to use, or rebuild the native addon for the editor's Node:
   ```bash
   npm rebuild better-sqlite3-multiple-ciphers
   ```

## JSON mode

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor --json
```

`ok` is `true` only when `failures` is `0`.

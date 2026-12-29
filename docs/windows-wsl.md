# Windows and WSL notes

## Windows

1. Install Node.js `>=20.19.0` and Git for Windows.
2. Open PowerShell or Git Bash in the repository.
3. Run:

```powershell
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor
```

> **Note:** Expanded `doctor` checks (`npm.cmd`, `git`, all editor configs, MCP startup), `doctor --json`, and `--profile` require the next release (`3.0.0-alpha.4`) or a `master` checkout (`node index.js doctor`).

Path notes from the current code:

- User data defaults to `%USERPROFILE%\.scopekeep` (`os.homedir()`).
- VS Code workspace config is `.vscode\mcp.json`.
- Cursor config is `%USERPROFILE%\.cursor\mcp.json`.
- Claude Desktop config is `%APPDATA%\Claude\claude_desktop_config.json`.
- Git hooks are written under `.git\hooks\post-commit`, or under `core.hooksPath` / `.husky` when those are configured.
- `doctor` looks up `npm.cmd` and `git` on Windows.

Use the same repository path in the editor and in the terminal. Mixing a Windows checkout with a WSL Node install is a different environment.

Passive transcript capture is not considered launch-grade on Windows. Use direct MCP calls.

## WSL

Install Node.js and Git **inside** the WSL distro, then run the same `npx` commands from the Linux filesystem path of the repo (for example `/home/<user>/src/repo`), not from `/mnt/c/...` unless you intend to use the Windows checkout.

Keep `HOME` inside WSL so `~/.scopekeep` and editor configs stay in the Linux home directory.

## Spaces and non-ASCII paths

On Linux, `init --mcp=vscode --minimal` and `doctor` succeeded in a workspace path that contained spaces and non-ASCII characters. Quote paths in shells when they contain spaces.

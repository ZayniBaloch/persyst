# Prerequisites

These are the minimum versions ScopeKeep checks in `package.json` `engines` and in `scopekeep doctor`.

## All platforms

| Requirement | Minimum | How to verify |
| --- | --- | --- |
| Node.js | `>=20.19.0` | `node -v` |
| npm | Bundled with Node.js; must be on `PATH` | `npm -v` |
| Git | Any Git that provides `git` on `PATH` | `git --version` |

Optional:

- `@huggingface/transformers` only if you want MiniLM semantic embeddings. The default install uses lightweight embeddings.

## Linux

- Node.js 20.19 or newer from [nodejs.org](https://nodejs.org) or your distro, as long as `node -v` reports `>=20.19.0`.
- Git from your package manager.

Verified locally on Linux with Node.js 22.24.0, npm 10.9.9, and Git 2.43.0: `scopekeep init --mcp=vscode --minimal` followed by `scopekeep doctor` completed in 3 seconds.

## macOS

- Node.js 20.19 or newer.
- Git from Xcode Command Line Tools or Homebrew (`git --version`).

## Windows

- Node.js 20.19 or newer.
- [Git for Windows](https://git-scm.com/download/win) so `git` is on `PATH`.
- Use PowerShell, Command Prompt, or Git Bash. `npx` resolves to `npx.cmd`.

See [windows-wsl.md](windows-wsl.md) for path and hook notes.

## After install

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor
```

> **Note:** Expanded `doctor` checks (`npm`, `git`, data-dir write, MCP startup) and `doctor --json` require the next release (`3.0.0-alpha.4`) or a `master` checkout (`node index.js doctor`).

Doctor exits `0` when every blocking check passes. Warnings do not fail the command.

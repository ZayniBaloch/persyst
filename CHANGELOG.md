# Changelog

All notable changes to ScopeKeep are documented here. The project is in
public alpha; versions before 3.0.0 may break without notice.

## 3.0.0-alpha.3

- Moved npm publishing to the scoped package `@zainbaluch/scopekeep`
  (original unscoped `scopekeep` npm account is unavailable pending recovery).
- Updated generated MCP configs, `doctor` validation (accepting pinned
  `@zainbaluch/scopekeep@<version>` and flagging legacy unscoped or unpinned
  specs), README/docs install commands, VS Code extension default
  (`@zainbaluch/scopekeep@alpha`), and MCP Registry metadata (`server.json`)
  to the scoped package.
- No memory storage format change in this release.

## 3.0.0-alpha.2

- Generated MCP configs (VS Code, Cursor, Claude Code/Desktop, Continue,
  Gemini, Aider, opencode) launch pinned `npx -y scopekeep@3.0.0-alpha.2`
  instead of a nonexistent local `index.js`.
- `doctor` fails (exit 1) on broken or unpinned VS Code configs instead of
  passing them.
- `--help` / `help` and `--version` exit cleanly; unknown commands exit 2
  with a hint instead of starting the MCP server and hanging.
- `init` discloses what it will write, supports `--dry-run`, `--minimal`,
  `--no-ingest`, `--no-hook`, backs up existing configs, appends to an
  existing post-commit hook instead of overwriting it, respects
  `core.hooksPath`/husky, and refuses invalid JSON unchanged.
- README uses one consistent pinned npx quickstart; alpha dist-tag and the
  `persyst-mcp` -> `scopekeep` migration are documented.
- Generated rule files and FYP documents are gitignored and untracked;
  personal paths scrubbed from the repo; tests no longer dirty the
  checkout.
- Full test suite green: 36/36 test files.

## Earlier

Pre-alpha history lives in the git log. ScopeKeep was previously developed
under the name persyst / persyst-mcp; those names remain only as documented
legacy aliases.

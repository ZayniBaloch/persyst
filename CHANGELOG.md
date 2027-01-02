# Changelog

All notable changes to ScopeKeep are documented here. The project is in
public alpha; versions before 3.0.0 may break without notice.

## Unreleased

## 3.0.0-alpha.5

- **Superseded decisions demoted on recall (#126, #127)**: reversed/pending decisions rank below the current decision and are labelled, instead of the stale one surfacing first.
- **OpenCode support (#122, #128)**: `scopekeep init --mcp=opencode` as the 14th supported client.
- **Missing npm is a warning, not a failure (#123, #129)**: minimal-PATH `init`/`doctor` no longer exit 1 when npm is absent.
- **Secret scanner coverage (#131, #132)**: redacts Stripe live/restricted underscore keys, npm/PyPI/Google/Hugging Face/Groq/xAI keys, URL query-string tokens, Authorization Basic, and cookie session values before storage.
- **Scale performance (#125, #136)**: batch add in one transaction, vector/embedding caching, startup fast-path, and a repeatable scale benchmark with first-run vs warm numbers reported separately.

## 3.0.0-alpha.4

- **Zero-native WASM SQLCipher driver & concurrent init lock (#84, #98)**:
  - Replaced native `better-sqlite3-multiple-ciphers` and `sqlite-vec` dependencies with `sqlite-wasm-cipher` (pure WebAssembly SQLCipher + FTS5 + pure-JS vector search), eliminating Node ABI mismatches and C++ toolchain / `node-gyp` build requirements across Node 20/22/24/26 and Alpine/musl.
  - Added file-based lockfile serialization for concurrent fresh database and encryption-key initialization (`#98`).
- **Complete 13-client MCP coverage & launch hardening (#85, #86, #87, #100, #106, #112, #117)**:
  - Completed `scopekeep init --mcp=...`, `doctor`, and docs/site coverage for all 13 MCP clients: `vscode`, `cursor`, `claude-code`, `claude-desktop`, `codex`, `windsurf`, `gemini-cli`, `antigravity`, `continue`, `zed`, `cline`, `roo`, and `aider` (`#86`, `#112`).
  - Hardened GUI/headless editor and hook launches (`#87`, `#100`, `#117`): resolved absolute `node` and `npx-cli.js` paths (eliminating bare `node`/`npx`/`.cmd` fallbacks in `bin/init.js`, `bin/setup.js`, `bin/diagnostics.js`, and `hooks/persyst-hook.js`), fixed workspace root resolution under arbitrary GUI `cwd`, and flagged missing or ephemeral `_npx` hook paths in `doctor`.
  - Added an editor-launch E2E CI matrix (`#85`, `#106`) verifying minimal-PATH GUI launches, workspace overrides, and a bare-`npx` negative self-test across Linux, macOS, and Windows.
- **Versioned JSONL `v1.0` export/import schema (#92)**:
  - Added versioned JSONL `v1.0` export/import headers, schema validation, round-trip fidelity for metadata/anchors/timestamps, and `docs/EXPORT_FORMAT.md`.
- **Prose secret redaction & same-agent rule reversal review mode (#89, #90, #104, #105, #115)**:
  - Expanded `src/redact.js` to redact inline prose passwords (including short `>=6`-char passwords with digits/symbols), `aws_secret_access_key`, and vendor token prefixes while avoiding prose/slug false positives (`#89`, `#105`, `#115`).
  - Ensured same-agent rule reversals flag contradictions in review mode without silently auto-closing `valid_until` (`#90`, `#104`).
- **Import existing project rules (`scopekeep import-rules`, #91, #109, #114, #120)**:
  - Added `scopekeep import-rules [path]` (and alias `scopekeep import --from=rules`) to discover and import atomic rules from `CLAUDE.md`, `AGENTS.md`, `.cursorrules`, `.cursor/rules/*.mdc`, and `.github/copilot-instructions.md`, with automatic SHA-256 code-anchor attachment for staleness detection.
  - Supports `--dry-run`, `--scope=project|global`, `--namespace=<ns>`, and `--skip-embeddings`.
  - Hardened (#109): redacts secrets before CLI output, deduplication, or embedding generation; deduplicates repeated redacted imports (including `--scope=global` and `--skip-embeddings`) and existing unprefixed memories; skips boilerplate sections (`License`, `Overview`, and ScopeKeep-injected context blocks); and keeps `--dry-run` strictly read-only with zero filesystem or database writes.
  - Documented `import-rules` usage, `--namespace` / project-anchor / sealed-mode caveats in `README.md`, `docs/docs.html`, and `CHANGELOG.md` (`#114`, `#120`).
- **Node ABI mismatch protection & Cursor CLI (`cursor-agent`) support (#82)**:
  - `scopekeep init` and `scopekeep setup` now write the absolute Node (`process.execPath`) or sibling `npx` path into editor and hook configs so editors with bundled Node runtimes never launch ScopeKeep under a mismatched runtime.
  - MCP server startup now eagerly verifies the project SQLite connection before connecting stdio (`verifyDatabaseStartup()`), failing fast with clear diagnostics instead of advertising tools that crash on every call.
  - `scopekeep init` and `doctor` now detect Cursor CLI (`cursor-agent` on `PATH`, `~/.local/share/cursor-agent`, `/opt/cursor-agent`, `~/.cursor/agent-cli-state.json`), auto-configure `~/.cursor/mcp.json`, print the `cursor-agent mcp enable scopekeep` approval step, and report `cursor-agent` readiness (`ready` vs `needs approval`).
- **First-run UX polish (#77)**:
  - `scopekeep doctor` now marks undetected editors and undetected Claude Code hooks as `INFO` (`not detected (skipped)`) instead of counting them as warnings, and uses `not configured` wording (never `broken`) for missing editor configs.
  - `scopekeep init` and `doctor` now share `resolveHooksDir` (including `git rev-parse --git-path hooks`), and `init` verifies the written post-commit hook exists on disk before reporting `[OK]`.
  - `hooks/persyst-hook.js` now falls back from HTTP to stdio silently on `stderr` unless `SCOPEKEEP_DEBUG=1` (or `PERSYST_DEBUG=1`) is set.
  - `scopekeep init` now prints `.agents/AGENTS.md` instead of bare `AGENTS.md`.
- **Blocking macOS CI & concurrency (#78, #83)**:
  - Added PR-only `concurrency` (`cancel-in-progress` for `pull_request`, never cancelling `master`/`v*` tags/`workflow_dispatch`), `max-parallel: 3` on `test-macos`, pinned Apple Silicon (`macos-15`) with a 2-version PR matrix (`20.19.0`, `24`) plus `Editor launch matrix (macos-15)`, and full 5-version + Intel (`macos-15-intel`, replacing retired `macos-13`) matrix on `master`/tags, made `test-macos` blocking, added `timeout-minutes` to every job, and gated `publish` on the full matrix.
  - Packed-tarball smoke (`test/e2e_pack_smoke.js`) now explicitly verifies `doctor --json` and exact tool counts (`8` core, `23` full).
- **Zod 4 migration (#63)**:
  - Upgraded `zod` from `^3.23.0` to `^4.6.7`, resolving `GHSA-mrhx-c7xc-m3w5` (`npm audit` reports 0 vulnerabilities).
  - Migrated `scopekeep_advanced` router `args` schema to `z.record(z.string(), z.unknown())` and added regression coverage verifying all 23 MCP tool schemas, parameter names, defaults, validation errors, and stored memory format remain unchanged across `core`, `full`, and `compact` profiles.
- **Cross-platform CI**:
  - GitHub Actions now tests Ubuntu, macOS, and Windows across Node 20.19.0, 20, 22, 24, and 26, plus npm 9/10, Docker Alpine/Debian, and a restricted-HOME job (with macOS in a non-blocking job so runner queue cancellations never block releases).
  - Added `npm run lint` and a packed-tarball `npx` smoke test covering init, MCP profiles, memory add/search/export, sealed vs shared mode, and the compact hook.
  - Windows smoke cleanup waits for MCP children and retries directory removal. Restricted-HOME runs keep the npm cache on a writable path. Node 20 on Windows upgrades to npm 11 (bundling node-gyp 12.4+) so both `npm ci` and nested tarball installs detect Visual Studio 2026. Alpine/musl accepts the documented sqlite-vec JS fallback when the glibc prebuild cannot load.
- **CLI UX**:
  - Every command supports `--help` with examples. Root help documents zero-flag `scopekeep init`.
  - CLI errors print a message without a stack trace unless `--debug` or `SCOPEKEEP_DEBUG=1`.
  - ANSI color is disabled for `NO_COLOR`, `CI`, non-TTY, `--no-color`, and `--json`.
  - Successful `init` prints a short next-steps list.
- **Docs and guides (#58, #53)**:
  - README now points to `docs/` for prerequisites, quickstart, editor setup, troubleshooting, Windows/WSL notes, and `--profile`.
  - Public HTML docs describe the default `core` profile (8 tools) and the `--profile full` opt-in.
- **`scopekeep doctor` preflight (#57)**:
  - Doctor now checks Node/npm against `engines`, git, data-dir write access, native SQLite, optional sqlite-vec, detected editors and config validity, git/Claude hooks, and MCP stdio startup.
  - Failures print a pass/fail table with exact fix instructions and exit non-zero. `--json` emits the same report as JSON.
  - `init` runs the same checks after a non-dry-run setup.
- **Security hardening (#60)**:
  - Data directories are created with POSIX `0700`; key, token, and database files are restricted to `0600`, with best-effort Windows ACL tightening via `icacls`.
  - `hashFileNormalized` refuses to hash a symlink path so a swapped link cannot be followed during anchor hashing.
  - npm overrides updated to patched transitive versions that still support Node.js 20 (`hono@4.13.28`, `@hono/node-server@2.1.6`, `body-parser@2.4.0`, `fast-uri@3.1.9`, and related packages).
- **Code anchors treat unverifiable recall paths as stale (#54)**:
  - If an anchored file is later replaced by an escaping symlink, a secret/credential path, or otherwise fails recall-time validation, the memory is marked `stale: true` with `stale_reason: "anchor_unverifiable"` and the path listed in `stale_paths`. The rejected target is never read or hashed.
  - `workspace_root_missing` still produces no stale flag.
- **Hook npx child no longer passes `--profile` to published alpha.3 (#70)**:
  - The npx launch path now runs `npx -y <packageSpec>` with no `--profile` flag. Setup's pin and the `@alpha` fallback both resolve to published `@zainbaluch/scopekeep@3.0.0-alpha.3`, which rejects `--profile` with `Unknown command: --profile` and exits 2.
  - The hook still forces `SCOPEKEEP_TOOL_PROFILE=full` plus the legacy aliases, which published alpha.3 honors (23 tools). The local entry path continues to pass `--profile full`.
- **Hook child MCP profile isolation (#52)**:
  - `hooks/persyst-hook.js` forces `SCOPEKEEP_TOOL_PROFILE=full` (plus legacy aliases) on its internal MCP child, so a user shell exporting `SCOPEKEEP_TOOL_PROFILE=core` or `compact` no longer hides `ingest_git_commits`, `get_recent_memories`, or `get_important_memories` from the hook. The local entry also passes `--profile full`.
  - The interactive MCP server default remains `core` (8 tools).
- **CLI/SQLite startup hardening**:
  - Database connections now open lazily, so `--help`, `--version`, `init --help`, and editor-config setup no longer crash or create workspace databases just by importing modules.
  - Native addon ABI mismatches (for example Node.js 26 with a Node 22 prebuild) produce a clean diagnostic that recommends Node.js 20/22/24 LTS or `npm rebuild better-sqlite3-multiple-ciphers`, instead of an uncaught stack trace and `rm -rf ~/.npm/_npx`.
  - `doctor` reports native SQLite status and continues remaining checks when an encrypted database cannot be opened.
  - Production workspace paths containing the substring `test` no longer force an in-memory database.
- **Search and hook edge cases**:
  - FTS5 queries now quote tokens, ignore empty/whitespace input, tolerate punctuation/boolean operators, and cap very long queries.
  - History LIKE fallbacks escape `%`/`_` wildcards.
  - Claude Code hook handles empty/malformed stdin and missing events without throwing.
- **Default MCP tool profile changed to lean `core` (8 tools) with `--profile full` opt-in (#39)**:
  - **Behavior change:** Default MCP server startup now registers the 8 everyday core tools (`add_memory`, `save_conversation_insights`, `search_memories`, `get_memory`, `update_memory`, `delete_memory`, `get_memory_history`, `get_optimized_context`) instead of all 23 tools, cutting `tools/list` schema size by **68.2%** (`6,665` chars / `~1,666` tokens vs `20,980` chars / `~5,245` tokens).
  - **One-line opt-out for all 23 tools:** Pass `--profile full` (or `--profile=full`) or set `SCOPEKEEP_TOOL_PROFILE=full` to restore all 23 tools identically.
  - Legacy `--compact` / `SCOPEKEEP_TOOLSET=compact` (5 core tools + `scopekeep_advanced`) remains unchanged; invalid profile values exit with code `2` and a stderr message (never stdout).
- **Code-anchored staleness detection for technical memories (#40)**:
  - Added idempotent nullable `code_anchors` JSON column migration to both project (`src/database.js`) and global (`src/scopes.js`) SQLite schemas, storing repo-relative POSIX paths, CRLF-normalized SHA-256 hashes, optional `git_sha`, and `anchored_at`.
  - Added `src/anchors.js` with strict path-traversal, escaping-symlink, secret-file (`.env*`, `*.pem`, `*.key`, `id_rsa*`, `.npmrc`, `.git/`), and 1 MB size guardrails, plus optional `anchors` / `file_paths` parameters on `add_memory`, `save_conversation_insights`, and `update_memory` (carrying existing anchors forward unchanged on update unless new anchors are explicitly passed) and capped auto-detection for project-scoped technical memories.
  - Annotated recall results with non-destructive `stale`, `stale_reason` (`file_modified` / `file_deleted` / `skipped_too_large`), and `stale_paths`, and prefixed stale memories in `get_optimized_context` and `SessionStart (source: "compact")` injection with `[stale — verify against <path>]`.
- **Default mode changed to shared two-layer memory with opt-in sealed mode per repo (#28)**:
  - Workspaces now default to **shared mode**: a physically separate encrypted global user database (`~/.scopekeep/global/scopekeep-global.db`, key `~/.scopekeep/global/scopekeep.key`, `workspace_id = "global"`) stores cross-repo user preferences (`scope: "global"`), while repo-specific memories (`scope: "project"`) remain isolated in their existing per-workspace databases.
  - Existing installs upgrade safely without rewriting project databases (the global DB starts empty and is created lazily on first global write).
  - Project memories override conflicting global memories on retrieval; cross-layer conflicts always produce `review_required` proposals and never auto-supersede across layers.
  - Memories carry `scope` and stable `ref` (`project:<id>` / `global:<id>`); `get_memory`, `update_memory`, `delete_memory`, and `get_memory_history` accept `ref` or `id` + `scope` (bare `id` remains project-scoped).
  - Opt-in **sealed mode** (`scopekeep init --sealed`, optional `--commit-config` writing `.scopekeep.json`, or `SCOPEKEEP_SEALED=1`) fully disables global reads and writes and never opens the global database.
  - Added `scopekeep init --shared`, `privacy-export --include-global`, `purge-global --confirm=global`, and mode/global reporting in `status`, `doctor`, and signed attestations.
- **Compaction survival hook fix (#27)**: switched Claude Code compaction re-injection to `SessionStart` (`source: "compact"`), kept `PostCompact` as a harmless side-effect-only no-op, updated `scopekeep setup`, and added compaction hook diagnostics in `doctor`.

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

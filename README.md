# ScopeKeep

ScopeKeep is governed, local-first memory shared by default across your AI coding tools (global preferences + project memory), with opt-in sealed mode per repository. It keeps project memories physically isolated per repo, proposes conflicting-memory changes for review, redacts secrets before persistence, and produces signed retrieval evidence.

> **Release status:** ScopeKeep 3 is a public alpha, published under the npm `alpha` dist-tag (`latest` also points at the newest alpha until 3.0.0 stable). Pin the exact version in configs so an alpha never auto-upgrades under you.
>
> **Unreleased on `master` (next release `3.0.0-alpha.4`):** Default `core` profile (8 tools), `--profile`, expanded `doctor`, and `doctor --json` are on `master` only. Published `@zainbaluch/scopekeep@3.0.0-alpha.3` exposes the full 23-tool profile by default and runs the 8-check `doctor`. To use `master` today: `git clone https://github.com/ZayniBaloch/persyst.git && cd persyst && npm install && node index.js doctor`.
>
> **Migrating from `persyst-mcp` or unscoped `scopekeep`:** `persyst-mcp` is the older pre-hardening package, and unscoped `scopekeep` is no longer updated. Move to `@zainbaluch/scopekeep` instead, re-run `init` for your editor (existing configs are backed up first), then remove the old `persyst` or legacy unscoped `scopekeep` MCP server entry from your editor config once the new `@zainbaluch/scopekeep` entry works. Your local memories are not migrated automatically; export from the old install and `import` if you need them.

## What the current release does

- **Shared by default (two-layer memory)**: shares your personal global preferences (`scope: "global"`, stored in `~/.scopekeep/global/scopekeep-global.db`) across non-sealed workspaces while keeping repo-specific decisions, rules, and architecture (`scope: "project"`) physically isolated in per-repo encrypted databases. Project memories always override conflicting global preferences, and cross-layer conflicts become review proposals rather than silent overwrites.
- **Opt-in sealed mode per repo**: run `scopekeep init --sealed` (plus optional `--commit-config` to commit `.scopekeep.json`) or set `SCOPEKEEP_SEALED=1` for client/confidential repos. A sealed process never opens or creates the global database.
- Separates project workspaces by a canonical repository-root hash and enforces that boundary in memory, search, graph, watcher, statistics, and evidence queries.
- Supports MCP over stdio with built-in `init` and `doctor` coverage for 13 `--mcp` clients: `vscode`, `cursor`, `claude-code`, `claude-desktop`, `codex`, `windsurf`, `gemini-cli`, `antigravity`, `continue`, `zed`, `cline`, `roo`, and `aider` (see [docs/editors.md](docs/editors.md) for config paths and approval steps).
- Re-injects governed context after Claude Code compaction via `SessionStart` (`source: "compact"`).
- Keeps transcript capture off by default. Explicit capture directories and `SCOPEKEEP_CAPTURE_ENABLED=1` (alias `PERSYST_CAPTURE_ENABLED=1`) are required.
- Redacts common credential patterns before memory persistence across both project and global layers.
- Uses local SQLite, FTS5, and sqlite-vec. Default install is slim: lightweight deterministic embeddings, no ONNX download.
- Optional semantic embeddings: `npm install @huggingface/transformers` next to ScopeKeep (large, ~700MB with ONNX runtimes) for MiniLM vector search.
- Turns consolidation and contradiction handling into review proposals instead of silently mutating stored knowledge.
- Provides a complete workspace privacy export (`--include-global` in shared mode) and confirmation-gated, verified purges (`purge-workspace` and `purge-global --confirm=global`).
- Keeps the HTTP gateway off in production unless explicitly enabled and authenticated.

## Requirements

- Node.js 20.19 or newer
- npm (bundled with Node.js)
- Git

Details: [docs/prerequisites.md](docs/prerequisites.md). Windows/WSL: [docs/windows-wsl.md](docs/windows-wsl.md).

## Quick start

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor
```

No global install is required. `init` auto-detects editors and then runs doctor. Guides:

- [Quickstart](docs/quickstart.md)
- [Editor setup](docs/editors.md)
- [Tool profiles](docs/profiles.md)
- [Troubleshooting](docs/troubleshooting.md)

For confidential or client repos that must never read or write your global preference layer, opt into **sealed mode**:

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=vscode --sealed
# Optional: also write .scopekeep.json ({"sealed": true}) to commit for the whole team:
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=vscode --sealed --commit-config
# Switch back to shared mode locally:
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --shared
```

Mode precedence (highest first): `SCOPEKEEP_SEALED=1|0` env var > `<repo>/.scopekeep.json` > `~/.scopekeep/workspaces/<id>/settings.json` > default (`shared`). When an explicit `SCOPEKEEP_DB` / `PERSYST_DB` override or `SCOPEKEEP_USE_LEGACY_DB=1` is set, the global layer is disabled unless `SCOPEKEEP_GLOBAL_DB` is also set.

For VS Code, the setup command creates both workspace `.mcp.json` (Copilot native `mcpServers`) and legacy `.vscode/mcp.json` (`servers`) with a local stdio server and a portable `${workspaceFolder}` boundary. VS Code will ask the user to trust the MCP server before it starts.

To work from a source checkout instead:

```bash
npm install
node index.js
```

## Editor configuration

`init --mcp=vscode` writes both workspace `.mcp.json` (Copilot native `mcpServers`) and legacy `.vscode/mcp.json` (`servers`) with a pinned stdio server and `SCOPEKEEP_WORKSPACE_ROOT=${workspaceFolder}`. All 13 `--mcp` targets (`vscode`, `cursor`, `claude-code`, `claude-desktop`, `codex`, `windsurf`, `gemini-cli`, `antigravity`, `continue`, `zed`, `cline`, `roo`, `aider`) — with config paths and approval steps — are covered in [docs/editors.md](docs/editors.md).

## Local-first boundary

ScopeKeep stores memories and computes embeddings locally and does not initiate cloud synchronization. When an MCP client retrieves a memory, that client may include the returned text in a request to its configured AI provider. Review the client and model provider's data-handling policy separately.

Workspace databases are encrypted at rest by default. ScopeKeep creates a per-workspace key file with user-only permissions, or you can supply `SCOPEKEEP_DB_KEY` / `SCOPEKEEP_DB_KEY_FILE` from your own secret manager. Existing plaintext workspace databases are checkpointed and encrypted automatically on first open. Keep the key separate from database backups and continue using operating-system access controls and full-disk encryption for defense in depth.

Historical incident review is available through the read-only `get_memories_as_of` MCP tool. It accepts an ISO-8601 date or Unix timestamp and reconstructs the memory versions that were valid and already asserted at that instant.

## Privacy controls

```bash
node index.js privacy-export workspace-data.json                # add --include-global in shared mode
node index.js purge-workspace --confirm=<workspace-id>          # purge active workspace
node index.js purge-global --confirm=global                     # purge global preference layer separately
node index.js export memories.jsonl                             # portable JSONL backup (schema v1.0)
node index.js import memories.jsonl --dry-run                   # preview JSONL import
node index.js import memories.jsonl                             # write JSONL import
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 uninstall            # remove workspace wiring without deleting memories
```

`purge-workspace` leaves the global user preference layer intact, requires the exact active workspace ID, is unavailable to MCP agents, deletes all workspace-owned records, verifies zero rows remain, checkpoints the SQLite WAL, and runs `VACUUM`.

## Importing existing project rules (`import-rules`)

```bash
scopekeep import-rules --dry-run                                # strictly read-only preview (writes no DB/keys)
scopekeep import-rules                                          # alias: scopekeep import --from=rules
scopekeep import-rules CLAUDE.md --scope=project --namespace=shared --skip-embeddings
```

Discovers `CLAUDE.md`, `AGENTS.md`, `.cursorrules`, `.cursor/rules/*.mdc`, and `.github/copilot-instructions.md` (or an explicit path). Flags: `--dry-run` (read-only), `--scope=project|global`, `--namespace=<ns>` (default `shared`), and `--skip-embeddings`. Code anchors and staleness detection apply only to `--scope=project` imports; `--scope=global` is unavailable in sealed mode (`--sealed`). Secrets are redacted with `redactSecrets()` before output/dedup/storage, boilerplate sections (`License`, `Overview`, and ScopeKeep's injected context block) are skipped, and repeated or existing equivalent memories are deduplicated.

## MCP tool profiles (lean `core` default)

ScopeKeep starts in the lean **`core` profile by default** (8 tools: `add_memory`, `save_conversation_insights`, `search_memories`, `get_memory`, `update_memory`, `delete_memory`, `get_memory_history`, `get_optimized_context`), cutting per-turn `tools/list` schema overhead by **68.2%** (`~1,666` tokens vs `~5,245` tokens for all 23 tools).

To expose all 23 MCP tools (entities, git ingestion, audit export, attestation verification, token ROI, consolidation), opt into `full`:

```bash
# Via CLI flag:
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 --profile full

# Or via environment variable:
SCOPEKEEP_TOOL_PROFILE=full npx -y @zainbaluch/scopekeep@3.0.0-alpha.3
```

The legacy `compact` profile (`--profile compact` / `--compact` / `SCOPEKEEP_TOOLSET=compact`, 5 tools + `scopekeep_advanced` router) remains supported. Precedence: `--profile` > `SCOPEKEEP_TOOL_PROFILE` > legacy `SCOPEKEEP_TOOLSET` / `PERSYST_TOOLSET` / `--compact` > default `core`.

## Code-anchored staleness detection

Technical memories (`Decision:`, `Rule:`, `Config:`, `Stack:`, etc.) can be anchored to repo-relative source files via `anchors` (alias `file_paths`, up to 10 paths) on `add_memory`, `save_conversation_insights`, and `update_memory`, or auto-detected from explicit repo-relative paths in project-scoped technical memories (up to 5 existing files).

- Stores portable repo-relative paths, CRLF-normalized SHA-256 content hashes, and optional `git rev-parse HEAD` SHA (`null` outside git repos) in a nullable `code_anchors` column.
- On recall (`search_memories`, `get_memory`, `get_optimized_context`, `get_recent_memories`, `get_memories_as_of`, `get_important_memories`, `search_by_entity`, `get_memory_history`, `get_file_history`) and `SessionStart (source: "compact")`, changed, deleted, or unverifiable anchored files return non-destructive warnings (`stale: true`, `stale_reason: "file_modified" | "file_deleted" | "anchor_unverifiable"`, `stale_paths`) and prefix injected compaction context with `[stale — verify against <path>]`. An anchored path that is later replaced by an escaping symlink or a secret file is `anchor_unverifiable`; ScopeKeep does not read or hash that target.
- Rejects path traversal (`..`), absolute/drive/UNC paths, escaping symlinks, secret/credential files (`.env*`, `*.pem`, `*.key`, `id_rsa*`, `.npmrc`, `.git/`), and skips files over 1 MB (`stale_reason: "skipped_too_large"`).

## Optional HTTP gateway

The production HTTP gateway is disabled by default. Enable it only when required:

```bash
SCOPEKEEP_HTTP_ENABLED=1 SCOPEKEEP_API_KEY=<strong-random-token> node index.js
```

Binding beyond loopback requires an explicit API key. The generic `/tool` compatibility endpoint is separately gated by `SCOPEKEEP_ENABLE_GENERIC_TOOL=1`.

## Environment variables & legacy aliases

`ScopeKeep` is the public name. All runtime environment variables prefer the `SCOPEKEEP_*` prefix, while older `PERSYST_*` names remain supported as deprecated aliases so existing setups keep working:

| Canonical (`SCOPEKEEP_*`) | Deprecated alias (`PERSYST_*`) | Purpose |
| --- | --- | --- |
| `SCOPEKEEP_DIR` | `PERSYST_DIR` | Base storage directory (default `~/.scopekeep`) |
| `SCOPEKEEP_WORKSPACE_ROOT` | `PERSYST_WORKSPACE_ROOT`, `PERSYST_PROJECT_ROOT` | Canonical workspace root path |
| `SCOPEKEEP_WORKSPACE_ID` | `PERSYST_WORKSPACE_ID` | Explicit workspace ID override |
| `SCOPEKEEP_DB` | `PERSYST_DB` | Explicit project SQLite DB path override |
| `SCOPEKEEP_SEALED` | `PERSYST_SEALED` | `1` forces sealed mode (project-only); `0` forces shared mode |
| `SCOPEKEEP_PROJECT` | `PERSYST_PROJECT` | Project namespace merged with `shared` |
| `SCOPEKEEP_TOOL_PROFILE` | `PERSYST_TOOL_PROFILE` | MCP tool profile: `core` (default, 8 tools), `full` (all 23), or `compact` (5 + router) |
| `SCOPEKEEP_TOOLSET` | `PERSYST_TOOLSET` | Legacy tool profile alias (`full` or `compact`; overridden by `SCOPEKEEP_TOOL_PROFILE`) |
| `SCOPEKEEP_SEARCH_MODE` | `PERSYST_SEARCH_MODE` | Default retrieval mode (`hybrid` or `rrf`) |
| `SCOPEKEEP_AUTO_SUPERSEDE` | `PERSYST_AUTO_SUPERSEDE` | `1` auto-supersedes contradicted same-layer memories |
| `SCOPEKEEP_HTTP_ENABLED` | `PERSYST_HTTP_ENABLED` | `1` enables optional loopback HTTP/SSE gateway |
| `SCOPEKEEP_HOST` | `PERSYST_HOST` | HTTP gateway bind host (default `127.0.0.1`) |
| `SCOPEKEEP_API_KEY` | `PERSYST_API_KEY` | HTTP gateway bearer token |
| `SCOPEKEEP_TOKEN_FILE` | `PERSYST_TOKEN_FILE` | Custom gateway bearer token file path |
| `SCOPEKEEP_ALLOWED_ORIGINS` | `PERSYST_ALLOWED_ORIGINS` | Comma-separated CORS allowlist |
| `SCOPEKEEP_ENABLE_GENERIC_TOOL` | `PERSYST_ENABLE_GENERIC_TOOL` | `1` enables HTTP `POST /tool` endpoint |
| `SCOPEKEEP_MAX_BODY_BYTES` | `PERSYST_MAX_BODY_BYTES` | Max HTTP gateway payload bytes (default `1048576`) |
| `SCOPEKEEP_CAPTURE_ENABLED` | `PERSYST_CAPTURE_ENABLED` | `1` enables opt-in passive transcript watcher |
| `SCOPEKEEP_AUTO_CONSOLIDATE` | `PERSYST_AUTO_CONSOLIDATE` | `1` enables scheduled consolidation proposals |
| `SCOPEKEEP_ATTEST_QUERY_TEXT` | `PERSYST_ATTEST_QUERY_TEXT` | `1` stores raw query text instead of SHA-256 hash |
| `SCOPEKEEP_REINDEX_ON_START` | `PERSYST_REINDEX_ON_START` | `1` rebuilds missing vectors on gateway startup |
| `SCOPEKEEP_UPDATE_RULES` | `PERSYST_UPDATE_RULES` | `1` refreshes rule files after watcher ingestion |
| `SCOPEKEEP_DEBUG` | `PERSYST_DEBUG` | Enables verbose stderr diagnostics |
| `SCOPEKEEP_LIGHTWEIGHT_EMBEDDINGS` | `PERSYST_LIGHTWEIGHT_EMBEDDINGS` | `1` forces deterministic lightweight embeddings |
| `SCOPEKEEP_ALLOW_CLOUD_EGRESS` | `PERSYST_ALLOW_CLOUD_EGRESS` | `1` allows optional cloud LLM extraction worker |
| `SCOPEKEEP_CONFIG_FILE` | `PERSYST_CONFIG_FILE` | Custom watcher config file path |

## EU product posture

ScopeKeep is intended as a developer-support and context-governance tool. It must not be used for employee scoring, performance ranking, covert monitoring, emotion inference, or automated employment decisions.

The product provides technical controls that can support GDPR and EU AI Act governance, but it does **not** make a blanket compliance claim. Legal classification and obligations depend on the customer's deployment, data flows, contracts, users, and intended purpose. See [SCOPEKEEP-PRIVACY-MANIFEST.md](compliance/SCOPEKEEP-PRIVACY-MANIFEST.md).

## Known alpha limitations

- Passive VS Code/Cursor transcript capture is opt-in and not considered launch-grade on Windows; use direct MCP calls for reliable operation.
- Per-user and per-entity erasure are not claimed because the current schema does not reliably attribute every record to a data subject.
- Signed retrieval evidence is a product audit feature, not a certification or proof of regulatory compliance.
- Team administration, policy approval workflows, retention scheduling, and enterprise identity controls remain roadmap work.

## Test

```bash
npm test
npm run test:smoke
```

`npm test` runs the complete sequential suite across retrieval, isolation, privacy, security, SDK, gateway, and editor integration behavior.

## License

MIT. See [LICENSE](LICENSE).

## Governance benchmark

Reproducible, run it yourself: `node bench/governance-benchmark.mjs`

Latest run (2026-12-28, lightweight embeddings): cross-project leakage 0/20 queries, secret redaction 10/10 fixtures, contradiction detection 5/5 pairs, search p50 22ms including MCP spawn. Raw results in `bench/governance-results.json`. Small fixture sets, not a substitute for independent evaluation.

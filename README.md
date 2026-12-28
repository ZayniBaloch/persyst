# ScopeKeep

ScopeKeep is governed, local-first memory shared by default across your AI coding tools (global preferences + project memory), with opt-in sealed mode per repository. It keeps project memories physically isolated per repo, proposes conflicting-memory changes for review, redacts secrets before persistence, and produces signed retrieval evidence.

> **Release status:** ScopeKeep 3 is a public alpha, published under the npm `alpha` dist-tag — not `latest`. Pin the exact version in configs so an alpha never auto-upgrades under you.
>
> **Migrating from `persyst-mcp` or unscoped `scopekeep`:** `persyst-mcp` is the older pre-hardening package, and unscoped `scopekeep` is no longer updated. Move to `@zainbaluch/scopekeep` instead, re-run `init` for your editor (existing configs are backed up first), then remove the old `persyst` or legacy unscoped `scopekeep` MCP server entry from your editor config once the new `@zainbaluch/scopekeep` entry works. Your local memories are not migrated automatically; export from the old install and `import` if you need them.

## What the current release does

- **Shared by default (two-layer memory)**: shares your personal global preferences (`scope: "global"`, stored in `~/.scopekeep/global/scopekeep-global.db`) across non-sealed workspaces while keeping repo-specific decisions, rules, and architecture (`scope: "project"`) physically isolated in per-repo encrypted databases. Project memories always override conflicting global preferences, and cross-layer conflicts become review proposals rather than silent overwrites.
- **Opt-in sealed mode per repo**: run `scopekeep init --sealed` (plus optional `--commit-config` to commit `.scopekeep.json`) or set `SCOPEKEEP_SEALED=1` for client/confidential repos. A sealed process never opens or creates the global database.
- Separates project workspaces by a canonical repository-root hash and enforces that boundary in memory, search, graph, watcher, statistics, and evidence queries.
- Supports MCP over stdio for VS Code, Cursor, Claude Code, Codex, and other MCP clients.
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
- Git

## Quick start

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=vscode
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 doctor
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 status
```

No global install is required; every command goes through the same pinned `npx` invocation. `init --dry-run` prints every file it would create or modify without writing anything, and `init --minimal` writes only the editor MCP config. Existing editor configs and git hooks are backed up before modification, never overwritten.

For confidential or client repos that must never read or write your global preference layer, opt into **sealed mode**:

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=vscode --sealed
# Optional: also write .scopekeep.json ({"sealed": true}) to commit for the whole team:
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --mcp=vscode --sealed --commit-config
# Switch back to shared mode locally:
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 init --shared
```

Mode precedence (highest first): `SCOPEKEEP_SEALED=1|0` env var > `<repo>/.scopekeep.json` > `~/.scopekeep/workspaces/<id>/settings.json` > default (`shared`). When an explicit `SCOPEKEEP_DB` / `PERSYST_DB` override or `SCOPEKEEP_USE_LEGACY_DB=1` is set, the global layer is disabled unless `SCOPEKEEP_GLOBAL_DB` is also set.

For VS Code, the setup command creates `.vscode/mcp.json` with a local stdio server and a portable `${workspaceFolder}` boundary. VS Code will ask the user to trust the MCP server before it starts.

To work from a source checkout instead:

```bash
npm install
node index.js
```

## VS Code MCP configuration

The generated workspace configuration follows VS Code's native MCP format:

```json
{
  "servers": {
    "scopekeep": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@zainbaluch/scopekeep@3.0.0-alpha.3"],
      "env": {
        "SCOPEKEEP_WORKSPACE_ROOT": "${workspaceFolder}"
      }
    }
  }
}
```

This makes the direct MCP connection deterministic and project-portable. Passive IDE transcript capture is a separate opt-in feature and is not required for MCP retrieval.

## Local-first boundary

ScopeKeep stores memories and computes embeddings locally and does not initiate cloud synchronization. When an MCP client retrieves a memory, that client may include the returned text in a request to its configured AI provider. Review the client and model provider's data-handling policy separately.

Workspace databases are encrypted at rest by default. ScopeKeep creates a per-workspace key file with user-only permissions, or you can supply `SCOPEKEEP_DB_KEY` / `SCOPEKEEP_DB_KEY_FILE` from your own secret manager. Existing plaintext workspace databases are checkpointed and encrypted automatically on first open. Keep the key separate from database backups and continue using operating-system access controls and full-disk encryption for defense in depth.

Historical incident review is available through the read-only `get_memories_as_of` MCP tool. It accepts an ISO-8601 date or Unix timestamp and reconstructs the memory versions that were valid and already asserted at that instant.

## Privacy controls

Export all records owned by the active workspace (add `--include-global` in shared mode to include your global user layer):

```bash
node index.js privacy-export workspace-data.json
node index.js privacy-export workspace-and-global.json --include-global
```

Purge the active workspace (leaves the global user layer intact):

```bash
node index.js purge-workspace --confirm=<workspace-id>
```

Purge the global user preference layer separately:

```bash
node index.js purge-global --confirm=global
```

The purge command requires the exact active workspace ID, is unavailable to MCP agents, deletes all workspace-owned records, verifies that no rows remain, checkpoints the SQLite WAL, and runs `VACUUM`.

The memory-only JSONL backup format remains available:

```bash
node index.js export memories.jsonl
node index.js import memories.jsonl --dry-run
node index.js import memories.jsonl
```

Remove ScopeKeep's workspace integration without deleting memories:

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.3 uninstall
```

## Optional HTTP gateway

The production HTTP gateway is disabled by default. Enable it only when required:

```bash
PERSYST_HTTP_ENABLED=1 PERSYST_API_KEY=<strong-random-token> node index.js
```

Binding beyond loopback requires an explicit API key. The generic `/tool` compatibility endpoint is separately gated by `PERSYST_ENABLE_GENERIC_TOOL=1`.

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

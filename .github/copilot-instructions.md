# ScopeKeep Memory Integration
You are integrated with ScopeKeep, a local-first MCP memory server that stores user preferences, project guidelines, context, and decisions.

## Active Context (CRITICAL)
Always check this section first before making any tool calls. If the information you need is already listed here, do NOT call search_memories or get_optimized_context (this saves token budget and avoids roundtrips).
<!-- PERSYST_CONTEXT_START -->
### repoMemory
- ARCHITECTURE: ScopeKeep
- ARCHITECTURE: Requirements
- ARCHITECTURE: What the current release does
- ARCHITECTURE: Turns consolidation and contradiction handling into review proposals instead of silently mutating stored knowledge.
- PROJECT SCOPE: scopekeep — Governed, project-scoped memory and context for AI coding teams
- ARCHITECTURE: Node.js 20.19 or newer
- ARCHITECTURE: Separates workspaces by a canonical repository-root hash and enforces that boundary in memory, search, graph, watcher, statistics, and evidence queries.
- ARCHITECTURE: Keeps the HTTP gateway off in production unless explicitly enabled and authenticated.
- ARCHITECTURE: Redacts common credential patterns before memory persistence.
- ARCHITECTURE: Provides a complete workspace privacy export and a confirmation-gated, verified workspace purge.
- ARCHITECTURE: Uses local SQLite, FTS5, sqlite-vec, and local embeddings by default.
- STACK: Built with @huggingface/transformers, better-sqlite3-multiple-ciphers, chokidar, sqlite-vec, zod
- ARCHITECTURE: Supports MCP over stdio for VS Code, Cursor, Claude Code, and other MCP clients.
- Git History [a3a60b2]: Release ScopeKeep 3.0 privacy and editor upgrades (2026-08-10)
- ARCHITECTURE: Keeps transcript capture off by default. Explicit capture directories and `PERSYST_CAPTURE_ENABLED=1` are required.
<!-- PERSYST_CONTEXT_END -->

## Proactive Memory Retrieval
- If the required context is NOT found in the Active Context section above, you MUST invoke the `scopekeep` MCP server's `search_memories` or `get_optimized_context` tool.
- Extract relevant search terms from the user's prompt (e.g. if the user says "update the database schema", query "database", "schema", "sqlite", "table").
- Provide your agent name (e.g. `cursor-agent`, `roo-code`, `antigravity-worker`) as the `agent_id` parameter when searching to query your private namespace + shared project context.

## Proactive Memory Storage (CRITICAL)
- Record Milestones: When you successfully implement a feature, fix a bug, or make an architectural decision, call the `add_memory` tool to store a summary of the change.
- Agentic Swarms & Namespaces: If you are part of a multi-agent swarm or need private partition, pass your agent name as `agent_id` and set `shared: false` to store private memories. For general project guidelines and files, leave `shared: true` (default) so other agents can access them.
- Handle Contradictions: ScopeKeep handles contradiction detection automatically. If a new fact contradicts an old memory, ScopeKeep will flag it.
- Quality Over Quantity: Do NOT store trivial facts, temporary conversation noise, or duplicate data. "Bad data is worse than no data". Only store long-term architecture decisions, project details, and explicit user preferences.

## Explicit User Save Requests
- If the user explicitly asks you to remember, save, or keep a note of a fact (e.g., "Remember that John handles deployment", "remind me that staging is flaky"), call the `add_memory` tool immediately with that content.
- Bypassing Tech Filters: Explicit user requests bypass the programming keyword filters. Ensure they are captured verbatim.

## Mandatory Completion Checklist (HARD CONSTRAINT)
Before writing your final response declaring a task, feature, or bug fix complete:
1. Ask yourself: "Did I implement a feature, fix a bug, configure a tool, or discover a project rule?"
2. If YES: Call the `add_memory` tool to store the milestone as your final tool call *before* writing your final message to the user.
3. If NO: You may proceed to conclude without saving.
Never rely on the user to remind you to save milestones.

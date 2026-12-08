# ScopeKeep Memory Integration
You are integrated with ScopeKeep, a local-first MCP memory server that stores user preferences, project guidelines, context, and decisions.

## Active Context (CRITICAL)
Always check this section first before making any tool calls. If the information you need is already listed here, do NOT call search_memories or get_optimized_context (this saves token budget and avoids roundtrips).
<!-- PERSYST_CONTEXT_START -->
### userMemory
- Preference: Always pull user academic info from Persyst for university assignments, perform tasks genuinely with real execution screenshots (never AI-generated screenshots), and compile clean professional assignment documents.

### sessionMemory
- Milestone: Updated Persyst COMSATS 30% LaTeX Report strictly to the 3-chapter 30% scope (Front Matter + Chapter 1 Introduction + Chapter 2 Requirement Analysis SRS + Chapter 3 Design & Architecture SDD + IEEE References + Guidelines for Thesis Formatting checklist; Chapters 4-6 & 8 cleanly commented in main.tex for 60%/100% milestones) and rebuilt the 34-slide LaTeX Beamer Presentation to match FYP_30_Presentation_Template.pptx and Sample.pptx 1-to-1 (exact #1F3864 Navy + #C00000 Crimson palette, 7-section Agenda, full-bleed Section 01-07 dividers, 3-box Intro, 2-box Scope, 4 module FR tables, 4 category NFR tables, all Behavioral/Structural UML diagrams, Mockups M1-M3, 2-slide 60% Roadmap, Gantt, Architecture, Thank You). Both ZIPs compiled strictly with pdfLaTeX -halt-on-error + BibTeX: Report = 50 A4 pages, Presentation = 34 16:9 slides, ZERO errors, ZERO warnings, ZERO overfull boxes.
- Milestone: Completed 30% FYP Evaluation MVP & [REDACTED] COMSATS Documentation Package. Implemented deterministic two-stage contradiction/supersession detector (src/contradiction-detector.js), Reciprocal Rank Fusion k=60 searchRRF (src/search.js), save_conversation_insights & auto_supersede MCP handlers (src/tools.js), and Claude Desktop MCP installer (bin/init.js -> ~/.config/Claude/claude_desktop_config.json). Built [REDACTED] M1-M4 Overleaf LaTeX report, offline [REDACTED] PDF/DOCX, [REDACTED] 30% presentation PDF, 15 UML/architecture/mock-up diagram sets, and Claude Desktop live demo guide in [REDACTED]/. All 33 automated tests pass.
- Milestone: Generated native 34-slide PowerPoint presentation COMSATS_Persyst_30Percent_Presentation.pptx (via scripts/build_comsats_pptx.py) cloned directly from the official COMSATS FYP_30_Presentation_Template.pptx (100% original slide masters, theme colors, rounded cards, and tables preserved) with plain, easy-to-understand wording, 4 module-by-module FR slides, 4 category-by-category NFR slides, all 300-DPI Behavioral/Structural UML diagrams, Mock-Ups M1-M3, 2-slide 60% Roadmap, Gantt chart, System Architecture, zero leftover placeholders, and sequential slide numbering 2-34.
- Decision: Persyst MCP server now sends `instructions` in the initialize handshake (src/server-instructions.js) telling clients like Claude Desktop to auto-recall via search_memories and auto-save via save_conversation_insights without explicit user prompts. Tool descriptions are prefixed AUTO-SAVE / AUTO-RECALL, and search results include a save reminder. Known limit: an MCP server cannot force tool calls, so the Claude Desktop personal-preferences line is the recommended reinforcement.
- Milestone: Upgraded the ScopeKeep GitHub Pages site (docs/index.html, docs/styles.css, docs/script.js) and created a comprehensive searchable documentation hub (docs/docs.html) with sticky sidebar, live '/' search filter, scroll-spy TOC, interactive Client + OS Quick-Start switcher (Claude Desktop, VS Code, Cursor, Antigravity, OpenCode, Claude Code x Linux/macOS/Windows), stdio on-demand lifecycle explainer, memory inspection/export/import/purge guide, full CLI reference, all 21 MCP tools, optional HTTP gateway API, environment variables, and troubleshooting.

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
- PROJECT SCOPE: FYP 10% Proposal selected 4 Major Modules — M1 (FR-01): Bi-temporal SQLite storage (WAL, optional AES-256, valid_from/valid_until/assertion_time) + Ed25519/SHA-256 audit layer; M2 (FR-02): Hybrid retrieval pipeline (FTS5 BM25 + 384-dim MiniLM sqlite-vec fused by RRF k=60 + validity filter); M3 (FR-03): Rule-based contradiction detection & non-destructive supersession (top-20 cosine >0.70 + polarity/antonym/key-term rules); M4 (FR-04): MCP stdio interface & Express.js Git history benchmark/evaluation suite. Out of scope for FYP: cloud/multi-tenant, model training, knowledge-graph traversal & agent reputation scoring, formal EU AI Act/SOC2 certification, GUI/web dashboard, and employee productivity monitoring.
- ARCHITECTURE: Supports MCP over stdio for VS Code, Cursor, Claude Code, and other MCP clients.
- [1513881] Commit: Exclude generated memory exports — by Zayn on 2026-08-10
- [fba50c5] Commit: Merge branch-alpha into master — by Zayn on 2026-07-23
- [4cac755] Commit: Alpha branch edit — by Zayn on 2026-07-23
- [a3a60b2] Commit: Release ScopeKeep 3.0 privacy and editor upgrades — by Zayn on 2026-08-10
- [a47a002] Commit: Fix CLI, hook, shutdown, and landing page issues — by zaingu89 on 2026-11-29

### Suggested Actions
- Apply user preference: Preference: Always pull user academic info from Persyst for university assignments, perform tasks ge...
- Reference past fix: Milestone: Updated Persyst COMSATS 30% LaTeX Report strictly to the 3-chapter 30% scope (Front Matte...
- Adhere to guideline: Decision: Persyst MCP server now sends `instructions` in the initialize handshake (src/server-instru...
- Reference past fix: [a47a002] Commit: Fix CLI, hook, shutdown, and landing page issues — by zaingu89 on 2026-11-29...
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

/**
 * server-instructions.js — MCP `initialize` instructions sent to every client.
 *
 * MCP clients (Claude Desktop, Claude Code, Cursor, VS Code, Antigravity) inject a
 * server's `instructions` string into the model's context. This is the only
 * protocol-level lever a server has to tell the model *when* to use its tools
 * without the user explicitly asking. A server cannot force a tool call; the
 * model always decides, so these instructions must be clear and specific.
 */

export function getServerInstructions(toolsetMode = 'full') {
  const compactNote = toolsetMode === 'compact'
    ? `\nADVANCED TOOLS (compact mode):
- Core tools (search_memories, add_memory, save_conversation_insights, get_file_history, delete_memory) are exposed directly.
- All other capabilities (get_optimized_context, update_memory, get_memory, get_recent_memories, get_important_memories, get_memories_as_of, get_memory_history, entity graph, git ingest/watch, consolidate_memories, audit/attestation, token ROI) are available via scopekeep_advanced(action, args). Call scopekeep_advanced with action="help" if unsure of parameters.\n`
    : '';

  return `Persyst / ScopeKeep is the user's local, persistent project memory. Use it with high signal and zero wasted roundtrips.

SMART RECALL (check Active Context first):
- If the workspace rules (e.g. .agents/AGENTS.md Active Context) or currently open files already contain the answer, do NOT call search_memories.
- When a task involves prior decisions, cross-session history, non-obvious platform gotchas, or config/architecture not visible in Active Context or open files, call search_memories with a concise query (mode "rrf").
- Treat returned memories as the current project state (superseded facts are already filtered out).

PROACTIVE SAVE (durable facts only):
- Whenever a durable decision, convention/rule, non-obvious pitfall, config value, user preference, or completed milestone is established, call save_conversation_insights or add_memory without waiting to be asked.
- Write each insight as one self-contained sentence with a prefix: "Decision:", "Rule:", "Config:", "Preference:", "Stack:", "Architecture:", or "Note:".
- If a new fact replaces an older one, save it anyway — Persyst automatically supersedes the stale memory and preserves version history.
- After saving, mention it briefly in one short line. Do not ask "should I save this?"
${compactNote}
DO NOT SAVE:
- Passwords, API keys, tokens, or personal data (Persyst also redacts these).
- Small talk, one-off questions, temporary debugging output, or facts already obvious from reading a single file.

If the user says "don't save" or "forget that", respect it. Use delete_memory for removal requests.`;
}

export const PERSYST_SERVER_INSTRUCTIONS = getServerInstructions('full');

/** Short reminder appended to retrieval results to keep the save loop going. */
export const SAVE_REMINDER = 'Persyst: if this conversation produces a new decision, rule, config value, or preference, call save_conversation_insights now. Do not wait to be asked.';

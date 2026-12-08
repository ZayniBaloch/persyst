/**
 * server-instructions.js — MCP `initialize` instructions sent to every client.
 *
 * MCP clients (Claude Desktop, Claude Code, Cursor, VS Code, Antigravity) inject a
 * server's `instructions` string into the model's context. This is the only
 * protocol-level lever a server has to tell the model *when* to use its tools
 * without the user explicitly asking. A server cannot force a tool call; the
 * model always decides, so these instructions must be clear and specific.
 */

export const PERSYST_SERVER_INSTRUCTIONS = `Persyst is the user's local, persistent project memory. The user installed it so you remember project context across chats without being asked. Use it proactively. Do not wait for the user to say "save" or "remember".

AUTOMATIC RECALL (start of every task):
- Before answering a question about a project, codebase, stack, configuration, or prior decision, call search_memories with a short query built from the user's request (mode "rrf").
- Treat returned memories as the current project state. Memories that were superseded are already filtered out.

AUTOMATIC SAVE (during and at the end of a conversation):
- Whenever the user states or confirms something durable, call save_conversation_insights in the same turn, without asking permission. Durable means:
  - Decisions ("we switched to React 19", "use PostgreSQL", "drop Redux")
  - Conventions or rules ("always run tests before commit", "snake_case for DB columns")
  - Configuration facts (ports, rate limits, versions, environments, endpoints)
  - Preferences about how the user wants you to work
  - Architecture or stack facts, constraints, deadlines, and owners
- Write each insight as one self-contained sentence with a prefix: "Decision:", "Rule:", "Config:", "Preference:", "Stack:", "Architecture:", or "Note:".
- If a new fact replaces an older one, save it anyway. Persyst automatically supersedes the stale memory and keeps its history.
- After saving, mention it briefly in one short line (for example "Saved to Persyst: Decision: Frontend uses React 19."). Do not ask "should I save this?"

DO NOT SAVE:
- Passwords, API keys, tokens, or personal data (Persyst also redacts these).
- Small talk, one-off questions, temporary debugging output, or anything the user asks you not to store.

If the user says "don't save" or "forget that", respect it. Use delete_memory for removal requests.`;

/** Short reminder appended to retrieval results to keep the save loop going. */
export const SAVE_REMINDER = 'Persyst: if this conversation produces a new decision, rule, config value, or preference, call save_conversation_insights now. Do not wait to be asked.';

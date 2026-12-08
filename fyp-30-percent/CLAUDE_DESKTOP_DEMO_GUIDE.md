# Persyst 30% FYP Evaluation: Live Claude Desktop Demo Script

Claude Desktop is configured at `/home/zayn/.config/Claude/claude_desktop_config.json` with the local **`persyst`** MCP server (`PERSYST_SEARCH_MODE=rrf`, `PERSYST_AUTO_SUPERSEDE=1`).

## How automatic saving works
During the MCP `initialize` handshake, Persyst sends server **instructions** (`src/server-instructions.js`). They tell the model to:
- call `search_memories` at the start of any project question, and
- call `save_conversation_insights` **without being asked** whenever you state a decision, rule, config value, or preference.

> An MCP server can't force a tool call. The model always makes the final decision. That's why we also add one line to Claude's personal preferences (Step 0.3), which makes automatic saving reliable.

## Step 0: Before the evaluation (1 minute)
1. **Fully quit and reopen Claude Desktop** so it starts the updated `persyst` server and receives the new instructions.
2. Click the **Tools / connectors** icon next to the chat box and confirm **`persyst`** is connected.
3. **Settings → Profile → "What personal preferences should Claude consider in responses?"** Paste:
   > Persyst is my project memory. Search it at the start of project questions, and save any decision, rule, config value, or preference I state using save_conversation_insights automatically, without asking me first.
4. Optional terminal check:
   ```bash
   cd /home/zayn/persyst
   node index.js status
   ```

---

## Step 1: Claude saves insights without being told to (1 minute)
Open **Chat 1** and type a normal message. Don't mention Persyst or saving:
> *"We're building the backend API. We decided the frontend dashboard uses Vue 3, and the getUserById endpoint is rate-limited to 60 requests per minute."*

**What the committee sees:** Claude calls `save_conversation_insights` on its own and confirms in one line (for example "Saved to Persyst: Decision: …"). Persyst redacts secrets, creates a local 384-dim embedding, and stores the facts in encrypted SQLite.

---

## Step 2: Automatic bi-temporal supersession (45 seconds)
> *"Quick update: we migrated the dashboard from Vue 3 to React 19."*

**What the committee sees:** Claude saves the update by itself. Persyst detects that `React 19` replaces `Vue 3` on the same subject, **closes `valid_until` on the Vue 3 record**, and keeps it in history. Nothing is deleted.

---

## Step 3: New chat, Persyst feeds the context back (1 minute)
Click **New Chat** and ask naturally:
> *"Add a profile card component to the dashboard and respect our getUserById rate limit."*

**What the committee sees:**
- Claude calls `search_memories` on its own (Reciprocal Rank Fusion, `k = 60`, over FTS5 BM25 + `sqlite-vec`).
- Only **React 19** is returned (no stale Vue 3), plus the exact identifier **`getUserById`** (60 req/min) with an Ed25519-signed attestation.
- If asked *"Did you lose the Vue 3 history?"*: *"Show the memory history for dashboard components."* Claude shows Version 1 (Vue 3, closed) and Version 2 (React 19, active).

# MCP tool profiles

ScopeKeep starts in the lean **`core` profile by default**. That profile exposes 8 tools:

- `add_memory`
- `save_conversation_insights`
- `search_memories`
- `get_memory`
- `update_memory`
- `delete_memory`
- `get_memory_history`
- `get_optimized_context`

On a local `tools/list` check, the default server returned 8 tools.

## Opt into the full profile

All 23 tools are available only when you opt in:

```bash
npx -y @zainbaluch/scopekeep@3.0.0-alpha.4 --profile full
```

Or:

```bash
SCOPEKEEP_TOOL_PROFILE=full npx -y @zainbaluch/scopekeep@3.0.0-alpha.4
```

`--profile` accepts `core`, `full`, or `compact`.

## Legacy compact profile

`--profile compact`, `--compact`, and `SCOPEKEEP_TOOLSET=compact` still expose 5 core tools plus the `scopekeep_advanced` router.

## Precedence

Highest first:

1. `--profile`
2. `SCOPEKEEP_TOOL_PROFILE` (alias `PERSYST_TOOL_PROFILE`)
3. legacy `SCOPEKEEP_TOOLSET` / `PERSYST_TOOLSET` / `--compact`
4. default `core`

Invalid profile values exit with status `2`.

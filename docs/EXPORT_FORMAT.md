# ScopeKeep JSONL Export / Import Format (`v1.0`)

ScopeKeep exports and imports memories as UTF-8 **JSON Lines (`.jsonl`)**, one JSON object per line. Every record produced by `scopekeep export` carries `"schema_version": "1.0"` so third-party adapters (such as `memory-bridge`) can rely on a stable contract.

## CLI Usage

```bash
# Export active project memories to scopekeep-export-<timestamp>.jsonl
scopekeep export

# Export both project and global memories, including superseded/archived history
scopekeep export memories.jsonl --scope=all --all

# Preview an import without modifying any database
scopekeep import memories.jsonl --dry-run

# Import into a specific scope (preserving valid_until and anchors)
scopekeep import memories.jsonl --scope=project
```

## Schema v1.0 Fields

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `schema_version` | `"1.0"` | Yes | Fixed schema identifier for v1 records. |
| `id` | `number` | Yes | Numeric memory ID within its source scope. |
| `ref` | `string` | Yes | Scoped reference string (`"project:42"` or `"global:7"`). |
| `scope` | `"project" \| "global"` | Yes | Layer owning the memory. |
| `namespace` | `string` | Yes | Agent/project partition (`"shared"` by default). |
| `content` | `string` | Yes | Memory text content. |
| `importance` | `number` | Yes | Importance weight in `[0.0, 1.0]`. |
| `valid_from` | `number \| null` | Yes | Bi-temporal start timestamp (Unix milliseconds). |
| `valid_until` | `number \| null` | Yes | Bi-temporal end timestamp (Unix milliseconds), or `null` if active. |
| `superseded_by` | `number \| null` | Yes | Newer memory ID that superseded this record, or `null`. |
| `anchors` | `Array<CodeAnchor>` | Yes | Code-anchor records (`[{ path, content_hash, git_sha, anchored_at }]`) or `[]`. |
| `created_at` | `number \| null` | Yes | Creation timestamp (Unix seconds). |
| `source_type` | `string` | Yes | Provenance category (`"manual"`, `"agent"`, `"git_commit"`, `"rule_import"`, `"import"`, etc.). |

Additional optional fields (`parent_id`, `provenance`) may also be present and are ignored safely by adapters that only read the core v1 fields.

## Example JSONL File

```jsonl
{"schema_version":"1.0","id":1,"ref":"project:1","scope":"project","namespace":"shared","content":"Decision: Use Stripe Checkout for one-time payments in src/payments.ts","importance":1,"valid_from":1735480000000,"valid_until":1735483600000,"superseded_by":2,"anchors":[{"path":"src/payments.ts","content_hash":"a3f1...","git_sha":"9ab12cd","anchored_at":1735480000000}],"created_at":1735480000,"source_type":"manual"}
{"schema_version":"1.0","id":2,"ref":"project:2","scope":"project","namespace":"shared","content":"Decision: Switched to Paddle for one-time payments in src/payments.ts","importance":1,"valid_from":1735483600000,"valid_until":null,"superseded_by":null,"anchors":[{"path":"src/payments.ts","content_hash":"b9c4...","git_sha":"e45f678","anchored_at":1735483600000}],"created_at":1735483600,"source_type":"manual"}
```

## Versioning & Compatibility Rules

- **Additive minor changes** within `1.x` only add optional fields; existing v1 field names and types will not break.
- **Legacy imports:** `scopekeep import` continues to accept unversioned pre-v1 JSONL files (mapping `importance_score` → `importance` and `code_anchors` → `anchors`).
- **Round-trip fidelity:** `scopekeep import` preserves both `valid_until` (archived history) and `anchors` (code-anchored staleness metadata). Pass `--active-only` if you want to skip archived records during import.

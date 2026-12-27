# Contributing to ScopeKeep

Thanks for helping. ScopeKeep is governed, project-scoped memory for AI
coding agents: the core promise is that one project's context never leaks
into another. Changes that weaken isolation, redaction, or auditability
need a very good reason and tests.

## Setup

Requires Node >= 20.19.

```bash
git clone https://github.com/ZayniBaloch/persyst.git
cd persyst
npm ci
npm test
```

Note: install is heavy right now (embedding/native deps). That is tracked
in issue #9; please do not add new runtime dependencies without discussing
it first.

## Ground rules

- Product name is **ScopeKeep** everywhere. `persyst` / `persyst-mcp` /
  `PERSYST_*` may remain only as documented legacy aliases.
- Never commit generated rule files, personal paths, FYP documents, or
  local databases. CI rejects home-directory paths in tracked files.
- Tests must use temp workspaces and must not dirty the checkout.
- Add or update tests for behaviour changes, especially isolation,
  redaction, contradiction handling, and gateway auth.
- Keep PRs small and single-purpose. Describe what changed, why, and the
  test evidence.

## Reporting bugs

Open an issue with your OS, Node version, ScopeKeep version, the exact
command, and what happened vs. what you expected. For security issues, see
SECURITY.md instead.

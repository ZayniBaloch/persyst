# Security Policy

ScopeKeep is governed, project-scoped memory for AI coding agents. Security
reports are taken seriously, especially anything that breaks project
isolation, leaks context across workspaces, or exposes stored memories.

## Supported versions

ScopeKeep is currently in public alpha (3.0.0-alpha.x). Only the latest
alpha release receives security fixes. There is no long-term support branch
yet.

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Use GitHub's private vulnerability reporting on this repository
(Security tab -> "Report a vulnerability"), or contact the maintainer
through GitHub if that is unavailable.

Include:

- What you found and which version/commit
- Steps to reproduce, ideally a minimal project setup
- Impact: what data could leak, to whom, under what conditions

You should get an acknowledgement within a few days. Please give a
reasonable window to fix before public disclosure.

## Scope notes

- The HTTP gateway binds to 127.0.0.1 by default and requires a Bearer
  token. Binding it to a non-loopback address is your responsibility;
  treat the token like a password.
- Memories are stored locally. Anyone with access to your user account and
  the database/key files can read them; ScopeKeep is not a substitute for
  OS-level account security or full-disk encryption.
- Secret redaction is best-effort pattern matching, not a guarantee. Do not
  intentionally store credentials in memory.

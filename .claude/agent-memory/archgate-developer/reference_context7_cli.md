---
name: context7-cli
description: Context7 MCP tool fails here; use the ctx7 CLI instead
metadata:
  type: reference
---

`mcp__context7__resolve-library-id` / `mcp__context7__query-docs` fail in this environment with "Invalid API key" (keys must start `ctx7sk`). The user's global `~/.claude/rules/context7.md` already mandates the CLI path for any library/framework/SDK/CLI/cloud-service question, so this isn't a fallback — it's the normal path here.

Working alternative: `npx ctx7@latest library "<Name>" "<question>"` to resolve a library ID, then `npx ctx7@latest docs <id> "<question>"` to fetch docs. Used successfully for Mastra, oxlint, Bun, and lefthook docs while building the harness ([typescript-code-harness](./project_typescript_code_harness.md)).

**Why:** the MCP server's configured key is invalid; the CLI apparently uses a different auth path that works.
**How to apply:** don't retry the MCP tools after one failure in this project — go straight to the `ctx7` CLI via Bash.

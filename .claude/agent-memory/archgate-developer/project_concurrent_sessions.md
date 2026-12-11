---
name: concurrent-sessions
description: Multiple Claude Code sessions run on this repo at once; coordinate via SendMessage before touching shared files
metadata:
  type: project
---

This repo is routinely worked on by several Claude Code sessions in parallel (observed sessions named e.g. `-b8`, `-eb`, `-57` on 2026-12-11, all on the same working directory and git worktree — not separate worktrees).

**Why:** during the initial TypeScript harness build ([typescript-code-harness](./project_typescript_code_harness.md)), a peer session was concurrently adding test files from its own `IMPLEMENTATION.md` while this session built `package.json`/`tsconfig.json`/the ADRs — both landed cleanly only because each proactively messaged the other before touching shared config, and treated "changed on disk" notices as a signal to re-read and evaluate, not to revert.

**How to apply:**

- Before editing a file likely to be shared (`package.json`, `tsconfig.json`, `.oxlintrc.json`, `bunfig.toml`, `.archgate/adrs/*`, CI/hook config), check `ListAgents` for peer sessions on this repo and consider a heads-up `SendMessage` first, especially for a non-trivial change.
- When a "changed on disk" notice fires, read the new content and judge it on its merits — a peer's edit is often correct and should be kept, not reflexively reverted.
- `archgate session-context claude-code` reads the most-recently-modified JSONL transcript on the machine, which may belong to a peer session rather than this one when sessions are run close together in time — don't assume it's this session's own history.

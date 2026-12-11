---
name: typescript-code-harness
description: Harness architecture decisions and why — Mastra/Bun, Oxc toolchain, gate at 4 enforcement points
metadata:
  type: project
---

Built 2026-12-11 from `PLAN.md` (web-researched best practices for an AI-agent-maintained TypeScript codebase). Governed by ADRs ARCH-001, GEN-002, GEN-003, BE-001 in `.archgate/adrs/` — read those for current rules, this memory is about non-obvious choices behind them.

**Why Oxc over ESLint/Prettier/Vitest:** type-aware ESLint is slow enough that agents skip it; Biome has no type-aware rules; Bun's own test runner removes the need for a separate framework. Oxlint's type-aware backend (`oxlint-tsgolint`, built on TypeScript 7/typescript-go) is a different TS implementation than `tsc` (5.9) — the two can disagree; `tsc` stays the type authority, oxlint is the lint authority.

**Why all errors, no warnings:** agents ignore warnings; `.oxlintrc.json` is enforced (via GEN-002's own `.rules.ts`) to contain zero `"warn"` severities.

**Why a loop guard on the Stop hook:** a hook that unconditionally blocks "done" until green risks hanging the session on an unfixable failure. `validate-on-stop.sh` releases after 3 consecutive failures with a warning, rather than blocking forever.

**Known sharp edge:** `exactOptionalPropertyTypes: true` (enabled for the strictness it buys) repeatedly breaks third-party optional-field types — hit it three times in one session (Mastra's `LibSQLConfig`, `MastraStorageDomains`, and `@mastra/core/test-utils/llm-mock`'s mock models). The fix each time was conditional-spread the field or hand-roll a minimal object instead of using the library's own mock helper — not loosening the flag. See [[concurrent-sessions]] for how the Mastra-mock instance was discovered and documented (by a peer session, in ARCH-001).

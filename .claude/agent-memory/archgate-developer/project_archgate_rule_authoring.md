---
name: archgate-rule-authoring
description: Pitfalls when writing .archgate/adrs/*.rules.ts checks — override shadowing, self-matching, and probe-before-trust
metadata:
  type: project
---

Lessons from authoring Archgate `*.rules.ts` checks against `.oxlintrc.json` (2026-12-11). Each one was a real bug that passed review until a deliberate probe exposed it.

1. **Override shadowing.** A "rule X stays enabled" check that only tests `config.includes('"X": "error"')` passes even when an `overrides` entry sets `"X": "off"` for some files. Hit in GEN-005, GEN-003, and BE-001. Fix: also fail on `"X": "off"`, or use an approved-scope allowlist when scoped overrides are legitimate (GEN-005's `APPROVED_OVERRIDES` + `parseOverrides`). `.oxlintrc.json` is JSONC; strip full-line `//` comments before `JSON.parse`.
2. **Self-matching.** A rule that greps for a banned token (e.g. `@ts-ignore`) also scans `.archgate/**`, so writing that token literally in the rule's own message or description makes it flag itself. Hit twice in GEN-003. Describe banned tokens without spelling them out.
3. **New lint rules bite the rule files too.** `.archgate/adrs/*.rules.ts` are linted like any code. GEN-005's `no-duplicate-string` flagged `".oxlintrc.json"` repeated 3× in a rules file; use a `const CONFIG`.

**Why:** governance checks that silently pass are worse than none — they create false confidence.

**How to apply:** after writing any rules.ts check, probe it: mutate `.oxlintrc.json`/`package.json` to the violating state (including via an override), confirm `archgate check` fails, then restore. See [[typescript-code-harness]].

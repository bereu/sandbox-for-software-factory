---
id: GEN-003
title: Lint Suppression Policy
domain: general
rules: true
---

# Lint Suppression Policy

## Context

A strict harness ([GEN-002](./GEN-002-typescript-code-harness.md)) is only as strong as its escape hatches. When a check fails, the cheapest path for an agent is to silence it: `// oxlint-disable-next-line`, `/* eslint-disable */`, or `// @ts-ignore`. Each of these is sometimes legitimate (an untyped third-party callback, a known tool defect), but unexplained suppressions accumulate and quietly turn the gate off.

Pain points without a policy:

1. **Gate erosion**: file-wide disables hide every future violation in that file, not just the original one.
2. **Lost rationale**: a bare disable gives a reviewer no way to judge whether it is still needed.
3. **Stale suppressions**: disables outlive the code they excused and mask new problems.
4. **Type holes**: `@ts-ignore` and `@ts-nocheck` remove type checking silently.

Alternatives considered:

- **Ban all suppressions**: maximally strict, but forces worse workarounds (casts, wrapper functions) when a rule genuinely does not fit.
- **Allow suppressions freely and review manually**: relies on reviewers noticing; agents generate too many changes for that to hold.
- **Central config overrides only**: good for whole-file categories (tests, plugins), but too coarse for a single line.
- **Line-scoped suppressions with a mandatory reason, plus config overrides with comments** (chosen).

For sandbox-for-software-factory, every suppression must be visible, scoped to one line, and justified in place. Related: [TypeScript Code Harness](./GEN-002-typescript-code-harness.md), [Mastra Boundary Schemas](./BE-001-mastra-boundary-schemas.md).

## Decision

Inline lint suppressions MUST be line-scoped and MUST carry a reason after `--`:

```ts
// oxlint-disable-next-line typescript/no-explicit-any -- SDK callback is typed as any upstream
```

- File-wide or region-wide disables (`oxlint-disable`, `eslint-disable` without `-line`/`-next-line`) are forbidden.
- Disables without a rule name are forbidden (`unicorn/no-abusive-eslint-disable`).
- Unused disables fail the lint (`options.reportUnusedDisableDirectives: "error"`).
- `@ts-ignore` and `@ts-nocheck` are forbidden. Fix the type, or parse the value with Zod.
- Categories of files that legitimately need a rule off (tests, oxlint plugins, Archgate rule files) MUST use a commented `overrides` entry in `.oxlintrc.json`, not inline disables.

## Do's and Don'ts

### Do

- **DO** fix the code before considering a suppression.
- **DO** write `// oxlint-disable-next-line <plugin/rule> -- <why this is safe>` on the line above the exception.
- **DO** name exactly one rule per suppression when possible.
- **DO** use a commented `overrides` block in `.oxlintrc.json` for whole file categories.
- **DO** delete a suppression as soon as the underlying cause is fixed (the linter reports unused ones).

### Don't

- **DON'T** write `/* oxlint-disable */`, `/* eslint-disable */`, or any file-wide disable.
- **DON'T** write a disable without a `-- reason`.
- **DON'T** use `@ts-ignore` or `@ts-nocheck`.
- **DON'T** turn a rule off globally in `.oxlintrc.json` to silence one occurrence.

## Consequences

### Positive

- **Auditable exceptions:** every suppression explains itself at the call site.
- **Minimal blast radius:** line scope means new violations elsewhere in the file still fail.
- **No stale suppressions:** unused directives fail the gate.
- **Reviewable intent:** reviewers judge the stated reason instead of guessing.

### Negative

- **Extra friction:** writing a reason slows down legitimate suppressions.
- **Reason quality is not machine-checked:** `-- fix later` satisfies the rule.
- **Custom plugin maintenance:** `archgate/require-disable-reason` is project code that must track oxlint's plugin API.

### Risks

- **Agents write meaningless reasons.** **Mitigation:** reviewers reject vague reasons; suppressions are grep-able (`oxlint-disable-next-line`) for periodic audit.
- **oxlint JS plugin API (alpha) changes.** **Mitigation:** `.archgate/lint/oxlint.test.ts` runs the plugin against fixtures in every `bun run validate`, so a breaking change fails CI immediately.

## Compliance and Enforcement

### Automated enforcement

- oxlint `archgate/require-disable-reason` (`.archgate/lint/oxlint.js`): reports file-wide disables and disables without `-- reason`.
- oxlint `unicorn/no-abusive-eslint-disable` and `options.reportUnusedDisableDirectives: "error"`.
- `GEN-003-lint-suppression-policy.rules.ts`:
  - `suppression-lint-enabled`: the three lint guards above stay enabled.
  - `no-ts-suppressions`: no `@ts-ignore` / `@ts-nocheck` in `src/` or `.archgate/`.

### Manual enforcement

Reviewers MUST read every new suppression's reason and reject ones that do not explain why the code is safe.

### Exceptions

None for file-wide disables. New `overrides` categories require a comment and reviewer approval.

## References

- [TypeScript Code Harness](./GEN-002-typescript-code-harness.md)
- [Mastra Boundary Schemas](./BE-001-mastra-boundary-schemas.md)
- [Oxlint inline ignore comments](https://oxc.rs/docs/guide/usage/linter/ignore-comments.html)
- [unicorn/no-abusive-eslint-disable](https://oxc.rs/docs/guide/usage/linter/rules/unicorn/no-abusive-eslint-disable)

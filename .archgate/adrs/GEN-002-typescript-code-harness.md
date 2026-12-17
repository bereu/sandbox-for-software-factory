---
id: GEN-002
title: TypeScript Code Harness
domain: general
rules: true
---

# TypeScript Code Harness

## Context

Most code in this repository is written or changed by AI coding agents. Agents follow written conventions unreliably, but they reliably react to a failing command. A rule enforced by a tool is therefore far more durable than the same rule in `CLAUDE.md`. The harness is the set of deterministic checks every change must pass.

Pain points without a harness:

1. **Silent type holes**: without `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess`, `undefined` leaks through optional properties and index access.
2. **Ignored warnings**: agents treat lint warnings as noise; a warning-level rule is effectively disabled.
3. **Unvalidated `done`**: an agent can declare work complete without running tests, lint, or typecheck.
4. **Drift between local, hooks, and CI**: different commands in different places let violations through the gaps.

Alternatives considered:

- **ESLint + typescript-eslint + Prettier**: the mature default, but type-aware ESLint is slow enough that agents skip it, and it needs three tools and many plugins.
- **Biome**: fast lint + format, but no type-aware rules (`no-floating-promises`, `no-unsafe-*`), which catch the bugs agents produce most.
- **tsc only**: catches type errors but not complexity, unsafe `any` flows, or dead code.
- **Oxc toolchain (oxlint type-aware + oxfmt) + tsc + bun test + knip** (chosen): fast enough to run on every edit, type-aware rules, Prettier-compatible formatting, and Bun's built-in test runner.

For sandbox-for-software-factory, the harness is the primary quality control, so it MUST be fast, strict, and identical everywhere it runs. Related: [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md), [Lint Suppression Policy](./GEN-003-lint-suppression-policy.md).

## Decision

`bun run validate` is the single quality gate. It MUST run, fail-fast, in this order: `format:check` (oxfmt) → `typecheck` (tsc) → `lint` (oxlint, type-aware) → `knip` → `test` (bun test with coverage threshold) → `test:oracles` (the Vitest oracle lane, [GEN-006](./GEN-006-oracle-testing-with-tanstack-oracles.md)) → `test:diff-coverage` → `test:integrity` (both [GEN-004](./GEN-004-test-strategy-for-agent-driven-development.md)) → `test:specs` ([GEN-007](./GEN-007-spec-and-acceptance-criteria-traceability.md)) → `archgate check`.

The same gate runs in four places:

1. **Edit time**: Claude Code `PostToolUse` hook lints each edited JS/TS file (`.claude/hooks/lint-edited-file.sh`).
2. **Done time**: Claude Code `Stop` hook runs `bun run validate` and blocks completion until it passes (`.claude/hooks/validate-on-stop.sh`, released after 3 consecutive failures).
3. **Git**: lefthook `pre-commit` formats and lints staged files; `pre-push` runs `bun run validate`.
4. **CI**: `.github/workflows/ci.yml` runs `bun run validate` on every push to `main` and every PR.

Configuration invariants:

- `tsconfig.json` MUST enable `strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `noImplicitReturns`, `noImplicitOverride`, `noPropertyAccessFromIndexSignature`, `noUnusedLocals`, `noUnusedParameters`, and `isolatedModules`.
- `.oxlintrc.json` MUST use only `error` or `off` severities — never `warn`. `options.typeAware` MUST be `true`.
- Maintainability caps: `complexity` ≤ 10, `max-depth` ≤ 3, `max-params` ≤ 3, `max-lines` ≤ 300, `max-lines-per-function` ≤ 60 (tests exempt from the size caps).
- `bunfig.toml` coverage thresholds only ever increase.

Scope: tooling, configuration, and gates. Code layout is [ARCH-001](./ARCH-001-mastra-application-layout-on-bun.md); disable comments are [GEN-003](./GEN-003-lint-suppression-policy.md).

## Do's and Don'ts

### Do

- **DO** run `bun run validate` before declaring any task complete.
- **DO** fix the code when a check fails; read the rule ID in the output and address the cause.
- **DO** add a co-located `*.test.ts` for every new non-trivial function in `src/lib/`.
- **DO** raise `coverageThreshold` in `bunfig.toml` when coverage rises.
- **DO** add new lint rules as `"error"`.
- **DO** parse external data with Zod instead of `as` casts (enforced by `typescript/no-unsafe-type-assertion`).

### Don't

- **DON'T** set any rule to `"warn"` or pass `--max-warnings`.
- **DON'T** loosen `tsconfig.json` strict flags, lower coverage thresholds, or delete tests to get a green gate.
- **DON'T** skip hooks with `git commit --no-verify` or `git push --no-verify`.
- **DON'T** add ESLint, Prettier, Biome, Jest, or Vitest as tools; their roles are filled by oxlint, oxfmt, and bun test. Exception: ESLint _plugins_ approved in [GEN-005](./GEN-005-lint-rules-against-vibe-coding-failure-modes.md) may be installed and executed through oxlint `jsPlugins`. The `eslint` package they pull in as a peer dependency MUST never be run (no `eslint` CLI, no `eslint.config.*`). Exception: Vitest runs the oracle lane only, through `vitest.oracle.config.ts` over `oracles/**/*.oracle.ts`, as decided in [GEN-006](./GEN-006-oracle-testing-with-tanstack-oracles.md).
- **DON'T** edit `.claude/hooks/*` or the gate scripts to bypass a failure.

## Consequences

### Positive

- **Fast feedback:** oxlint lints an edited file in milliseconds, so the edit hook does not slow agents down.
- **Strong guarantees:** type-aware rules catch floating promises, unsafe `any` flows, and unchecked casts.
- **One definition of done:** humans, agents, hooks, and CI all run `bun run validate`.
- **Maintainability:** size and complexity caps force small, composable functions.
- **Self-correcting agents:** failures print rule IDs and fix hints that agents act on directly.

### Negative

- **Strictness friction:** `exactOptionalPropertyTypes` requires conditional spreads for optional library options.
- **Young tools:** oxlint type-aware (tsgolint, TypeScript 7 based) and oxfmt release weekly; behavior can change between versions.
- **Gate latency at Stop:** the full gate runs on every agent stop.

### Risks

- **Tool regressions block all work.** **Mitigation:** exact versions in `bun.lock`; upgrade the Oxc tools in dedicated PRs that must pass CI.
- **Type-aware backend disagrees with tsc (TypeScript 7 vs 5.9).** **Mitigation:** tsc remains the type authority; tsconfig avoids options removed in TypeScript 7 (no `baseUrl`, explicit `types`).
- **Stop hook loops on an unfixable failure.** **Mitigation:** the loop guard releases the stop after 3 consecutive failures and tells the user.

## Compliance and Enforcement

### Automated enforcement

- `GEN-002-typescript-code-harness.rules.ts`:
  - `lint-errors-only`: `.oxlintrc.json` contains no `"warn"` severity.
  - `tsconfig-strict-flags`: every required strict flag is `true` in `tsconfig.json`.
  - `validate-gate-complete`: the `validate` script runs every gate step.
- CI fails the PR when `bun run validate` fails.

### Manual enforcement

Reviewers MUST reject changes that weaken `tsconfig.json`, `.oxlintrc.json`, `bunfig.toml`, `lefthook.yml`, `.claude/settings.json`, or `.claude/hooks/*` without an accompanying ADR update.

### Exceptions

Scoped rule overrides in `.oxlintrc.json` `overrides` MUST carry a comment explaining why. Broader exceptions require lead architect approval, documented as a separate ADR.

## References

- [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md)
- [Lint Suppression Policy](./GEN-003-lint-suppression-policy.md)
- [Mastra Boundary Schemas](./BE-001-mastra-boundary-schemas.md)
- [Oxlint type-aware linting](https://oxc.rs/docs/guide/usage/linter/type-aware)
- [Oxfmt](https://oxc.rs/docs/guide/usage/formatter)
- [Harness engineering — Martin Fowler](https://martinfowler.com/articles/exploring-gen-ai/harness-engineering.html)
- [Oracle Testing with TanStack Oracles](./GEN-006-oracle-testing-with-tanstack-oracles.md)
- [Knip](https://knip.dev)

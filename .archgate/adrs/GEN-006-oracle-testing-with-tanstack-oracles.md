---
id: GEN-006
title: Oracle Testing with TanStack Oracles
domain: general
rules: true
---

# Oracle Testing with TanStack Oracles

## Context

[GEN-004](./GEN-004-test-strategy-for-agent-driven-development.md) admits that coverage is not effectiveness: an agent can write a tautological test that runs every line and asserts nothing meaningful, and until mutation testing lands, every enforced gate still passes. Example-based unit tests also only check the inputs their author thought of. An agent writing both the code and its tests tends to pick the same inputs for both.

Pain points without a property layer:

1. **Author-chosen inputs**: `parseRetryAfter("120")` is tested; `""`, `"0x10"`, and `"1e3"` are not, although `Number()` accepts all three.
2. **No independent model**: a unit test compares the code against a value the same agent computed, often by reading the code.
3. **No measure of test strength**: line coverage cannot say whether a test would notice a changed operator or a dropped branch.

Alternatives considered:

- **StrykerJS mutation testing on `bun test`** (GEN-004, planned): measures test strength, but leaves the inputs author-chosen and adds no model.
- **Raw `fast-check` properties under `bun test`**: random inputs, but nothing requires the states a law needs to be reached, nothing checks that the model is independent, and nothing reports which production changes no property notices.
- **Vitest for the whole suite**: the runner TanStack Oracles needs, but it reverses GEN-002 and GEN-004 for every test and duplicates `bun test`.
- **TanStack Oracles in an isolated Vitest lane** (chosen): laws stated as properties against an independent model (`oracleProperty`), constructed histories that must reach each required state, calibrations that prove each check can fail, and a gap check (`oracle-gaps`) that mutates the owned production code and reports every change no law notices. Vitest runs only the oracle files; everything else stays on `bun test`.

For sandbox-for-software-factory, `src/lib/` holds framework-agnostic, deterministic logic (parsing, error classification) that is exactly what laws describe well, and agents need a check that does not depend on the inputs they choose. Related: [GEN-002](./GEN-002-typescript-code-harness.md), [GEN-004](./GEN-004-test-strategy-for-agent-driven-development.md), [GEN-005](./GEN-005-lint-rules-against-vibe-coding-failure-modes.md), [GEN-003](./GEN-003-lint-suppression-policy.md), [ARCH-001](./ARCH-001-mastra-application-layout-on-bun.md).

## Decision

Oracle tests MUST use `@tanstack/oracles` and form a separate lane beside GEN-004's L1–L4. This ADR is the only exception to GEN-002's and GEN-004's ban on Vitest.

- **Files**: oracle files MUST live in `oracles/` at the repository root and be named `*.oracle.ts`. `bun test ./src ./.archgate` never sees them (neither the directory nor the `.test.ts` suffix matches), and they never sit in `src/`. They are tests for GEN-002's size caps, so the `*.test.ts` size-cap override covers them too.
- **Runner**: Vitest runs only through `vitest.oracle.config.ts`, whose `include` is `oracles/**/*.oracle.ts`. No other Vitest config exists, and no file outside `oracles/` imports `vitest`.
- **Libraries**: `@tanstack/oracles`, `fast-check@4`, `vitest`, pinned to exact versions in `package.json` while Oracles is in preview.
- **Lint**: `@tanstack/eslint-plugin-oracles` runs through oxlint `jsPlugins` as an approved GEN-005 plugin, never through the ESLint CLI. Its `recommended` rules are enabled as `"error"` in an `oracles/**/*.oracle.ts` override; its `production` rule `oracle/probe-form` in a `src/**` override. oxlint cannot consume presets, so each rule is listed individually. `oracle/no-oracle-disable` crashes under oxlint (`sourceCode.getInlineConfigNodes` is not implemented), so it stays off; the `no-disable-in-oracle-lane` Archgate check replaces it and the preset's `noInlineConfig`.
- **Gate**: `bun run test:oracles` (`vitest run --config vitest.oracle.config.ts`) runs in `bun run validate` right after `test`. It is hermetic under GEN-004's definition.
- **Gap check**: `bun run oracles:gaps -- --source <file>` (`oracle-gaps --package . --config vitest.oracle.config.ts`) is how agents run oracles while working. It is too slow for the gate, so it runs on demand, never in `validate`.
- **Ownership of laws**: the repository's maintainers own the laws. An agent proposes a law with its source (docs, a test, an RFC, or a maintainer decision) and builds it only after approval.

Scope: the oracle lane, its tooling, and its files. It does not move any L1–L4 test off `bun test`, and it does not replace the planned StrykerJS lane.

## Do's and Don'ts

### Do

- **DO** follow `node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md` before creating or changing an oracle, or changing production code an oracle owns.
- **DO** put oracle files in `oracles/` as `<unit>.oracle.ts` and register laws only with `oracleProperty`, with a literal `owns` list (`src/lib/errors.ts#parseRetryAfter`).
- **DO** state each law as a "For every …" sentence with its source, and get maintainer approval before building it.
- **DO** give each law a calibration (a wrong answer its check must reject).
- **DO** run `bun run oracles:gaps -- --source <file> --seed <n>` with output to a unique `mktemp` log, record its PID, and stop it only by that PID.
- **DO** turn a confirmed bug into a failing law first, then fix production and show the run going green.
- **DO** upgrade with `bun add -d --exact @tanstack/oracles@<v> @tanstack/eslint-plugin-oracles@<v>`, then re-read the skills and re-run lint and the gap check.

### Don't

- **DON'T** import `vitest` outside `oracles/`, or add a Vitest config other than `vitest.oracle.config.ts`.
- **DON'T** put an oracle file in `src/` or name it `*.test.ts`; `bun test` would pick it up.
- **DON'T** run the ESLint CLI or add `eslint.config.*`; the oracle rules run inside oxlint (GEN-005).
- **DON'T** write any lint disable comment in `oracles/**`, or one naming an `oracle/` rule anywhere.
- **DON'T** weaken or quarantine an oracle: no `skip`, `test.fails`, loosened expectation, or narrowed `owns` list to close a gap.
- **DON'T** call a surviving mutant "equivalent". Widen the histories or the check, or report the gap.
- **DON'T** adopt or change a law without maintainer approval.
- **DON'T** add `oracle-gaps` to `bun run validate`; the gate runs `test:oracles` only.

## Consequences

### Positive

- **Inputs the author did not choose:** fast-check generates them, and constructed histories force the states each law needs.
- **Independent model:** a law compares production against a model of the promised behavior, not against the code.
- **Measured strength:** the gap check names every owned production change no law notices.
- **Contained exception:** Vitest touches only `oracles/`; L1–L4, coverage, and the edit-time lint are unchanged.
- **One linter:** the oracle rules run inside oxlint, so GEN-002's single lint toolchain holds.

### Negative

- **Second runner:** Vitest runs under Node beside `bun test`, adding a dependency tree and a second test command to the gate.
- **Preview software:** `@tanstack/oracles` is 0.0.x; options and lint rules change between releases.
- **Gate latency:** `test:oracles` adds a Vitest start-up to every `validate`, including the Stop hook.
- **Partial lint parity:** oxlint cannot apply the plugin's `noInlineConfig` and cannot run `oracle/no-oracle-disable`; an Archgate grep check covers both, without the plugin's AST precision.

### Risks

- **An Oracles upgrade breaks oracle files or silently stops a lint rule.** **Mitigation:** exact pins; upgrades happen in dedicated PRs that re-run a deliberate-violation probe for the oracle rules (GEN-005 admission criterion 2) and the gap check.
- **Vitest leaks into the main suite.** **Mitigation:** the `GEN-006-*.rules.ts` checks reject `vitest` imports and oracle files outside `oracles/`, and any other Vitest config.
- **Agents treat a green oracle run as done while gaps stay open.** **Mitigation:** the agent instructions in `CLAUDE.md` and the oracle skills require the gap check; reviewers check the gap report on PRs that touch owned code.

## Compliance and Enforcement

### Automated enforcement

- `GEN-006-oracle-testing-with-tanstack-oracles.rules.ts`:
  - `oracle-files-in-oracles-dir`: no `*.oracle.ts` outside `oracles/`, and no `*.test.ts` inside it.
  - `vitest-confined-to-oracles`: no `vitest` import in `src/**` or `.archgate/**`, and no `vitest.config.*` file.
  - `oracle-lane-wired`: `validate` runs `test:oracles`, which uses `vitest.oracle.config.ts`.
  - `oracle-packages-pinned`: `@tanstack/oracles`, `@tanstack/eslint-plugin-oracles`, `fast-check`, and `vitest` are pinned to exact versions.
  - `oracle-lint-rules-enabled`: every `oracle/*` rule that runs under oxlint is set to `"error"` in `.oxlintrc.json`.
  - `no-disable-in-oracle-lane`: no `eslint-disable`/`oxlint-disable` comment in `oracles/**`, and none naming an `oracle/` rule in `src/**`.
- GEN-005's `plugins-registered-and-pinned` covers the plugin's `jsPlugins` entry.

### Manual enforcement

Reviewers MUST verify:

1. Each new or changed law cites its source and has maintainer approval in the PR.
2. Each law has a calibration.
3. The PR shows the gap check output for the owned files, and every remaining gap is reported.

### Exceptions

None. Moving another test layer to Vitest requires lead architect approval and a separate ADR.

## References

- [TypeScript Code Harness](./GEN-002-typescript-code-harness.md)
- [Lint Suppression Policy](./GEN-003-lint-suppression-policy.md)
- [Test Strategy for Agent-Driven Development](./GEN-004-test-strategy-for-agent-driven-development.md)
- [Lint Rules Against Vibe-Coding Failure Modes](./GEN-005-lint-rules-against-vibe-coding-failure-modes.md)
- [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md)
- [TanStack/oracles](https://github.com/TanStack/oracles) · [Introducing TanStack Oracles](https://tanstack.com/blog/introducing-tanstack-oracles)
- [fast-check](https://fast-check.dev) · [Vitest](https://vitest.dev)

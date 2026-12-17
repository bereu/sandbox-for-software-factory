---
id: GEN-005
title: Lint Rules Against Vibe-Coding Failure Modes
domain: general
rules: true
---

# Lint Rules Against Vibe-Coding Failure Modes

## Context

Agent-generated code fails in characteristic, measurable ways. A 2026 audit of 200 deployed vibe-coded apps found at least one vulnerability in 91% of them. The best coding agent on the SUSVIBES benchmark was 57% functionally correct but only 11.8% secure. Code smells make up 89.3% of ~484k AI-introduced issues, and agent PRs are significantly more redundant than human ones. Recurring failure modes, numbered as in `LINT-PLAN.md` §1:

1. **P1 Insecure code**: hardcoded credentials, ReDoS-prone regexes, shell execution, dynamic code evaluation.
2. **P2 Duplication**: re-implementing existing logic because the agent lacked context.
3. **P3 Swallowed or mishandled errors**: empty `catch`, unused error bindings, throwing non-`Error` values.
4. **P5 Async mistakes** and **P6 truthiness/type bypasses**: `==`, nullable strings in conditions, unnecessary conditions from wrong type assumptions.
5. **P7 Placeholder code**: `TODO` markers and empty stub functions reported as finished work.
6. **P8 Hollow tests**: tests with no assertions, or assertions that cannot fail.
7. **P9 Complexity**: deeply nested logic that line-count caps alone do not measure.

[GEN-002](./GEN-002-typescript-code-harness.md) established the Oxc harness, but its baseline (`correctness`/`suspicious`/`perf` categories plus type-aware safety rules) leaves most of these unchecked. P4 (hallucinated imports) is already covered: `tsc` rejects unresolved modules and `knip` rejects unlisted dependencies.

Alternatives considered:

- **Write more custom `archgate/*` rules**: maximal control, but every rule is project code to maintain and test, and mature plugins already solve these problems.
- **Enable whole oxlint categories (`pedantic`, `style`, `restriction`)**: no code to maintain, but hundreds of rules with no link to an observed failure mode, mostly noise.
- **Adopt the ESLint CLI alongside oxlint**: full ecosystem compatibility, but a second, slower linter, against GEN-002's single-toolchain decision.
- **Cherry-pick native oxlint rules plus selected ESLint plugins executed by oxlint `jsPlugins`** (chosen): one linter, one config, and every rule maps to a failure mode.

For sandbox-for-software-factory, where most code is written by agents, each rule must be deterministic, map to a documented failure mode, and be verified to fire under oxlint before it is trusted. Related: [GEN-002](./GEN-002-typescript-code-harness.md), [GEN-003](./GEN-003-lint-suppression-policy.md), [GEN-004](./GEN-004-test-strategy-for-agent-driven-development.md), [BE-001](./BE-001-mastra-boundary-schemas.md).

## Decision

The rules below MUST stay enabled as `"error"` in `.oxlintrc.json`. Only existing rules are used: native oxlint rules, plus six published ESLint plugins loaded through oxlint `jsPlugins`. No new custom lint rules are written for this ADR.

| Problem            | Rules                                                                                                                                                                                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P1 insecure code   | `eslint/no-new-func`, `sonarjs/no-hardcoded-passwords`, `sonarjs/no-hardcoded-ip`, `sonarjs/os-command`, `security/detect-unsafe-regex`, `security/detect-child-process`, `security/detect-non-literal-regexp`, `regexp/no-super-linear-backtracking`, `no-secrets/no-secrets` |
| P2 duplication     | `sonarjs/no-identical-functions`, `sonarjs/no-duplicate-string`, `eslint/no-duplicate-imports`, `eslint/no-param-reassign`                                                                                                                                                     |
| P3 errors          | `eslint/no-empty`, `typescript/only-throw-error`, `eslint/prefer-promise-reject-errors`, `ai-guard/no-catch-without-use`                                                                                                                                                       |
| P5 async           | `typescript/return-await`                                                                                                                                                                                                                                                      |
| P6 type/truthiness | `eslint/eqeqeq`, `typescript/strict-boolean-expressions`, `typescript/no-unnecessary-condition`, `typescript/explicit-module-boundary-types`                                                                                                                                   |
| P7 placeholders    | `eslint/no-empty-function`, `eslint/no-warning-comments` (terms `todo`, `fixme`, `xxx`)                                                                                                                                                                                        |
| P8 hollow tests    | `ai-guard/no-assertionless-test`, `ai-guard/no-tautological-assertion`                                                                                                                                                                                                         |
| P9 complexity      | `sonarjs/cognitive-complexity` at 15, in addition to GEN-002's caps                                                                                                                                                                                                            |
| Config boundary    | `node/no-process-env` (off only in `src/mastra/index.ts` and `src/lib/config/**`)                                                                                                                                                                                              |

Approved external plugins, pinned to exact versions in `package.json` because oxlint `jsPlugins` is alpha:

| Package                           | Version | Why                                                                                                                                                                          |
| --------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eslint-plugin-sonarjs`           | 4.2.3   | Hardcoded credentials, duplication, cognitive complexity                                                                                                                     |
| `eslint-plugin-security`          | 4.2.1   | Unsafe regex, child processes                                                                                                                                                |
| `eslint-plugin-regexp`            | 3.3.3   | Catastrophic-backtracking regexes                                                                                                                                            |
| `eslint-plugin-no-secrets`        | 2.3.3   | Entropy-based secret detection                                                                                                                                               |
| `eslint-plugin-ai-guard`          | 1.4.10  | Agent-specific error and test checks                                                                                                                                         |
| `@tanstack/eslint-plugin-oracles` | 0.0.1   | Oracle shortcuts and the production probe form ([GEN-006](./GEN-006-oracle-testing-with-tanstack-oracles.md)); rules enabled only in the `oracles/**` and `src/**` overrides |

**Approved scoped overrides.** These are the only places a listed rule may be turned off, each with a commented `overrides` entry (GEN-003). Any other override that disables a listed rule is a violation.

| Rule                                 | Off only for                               | Why                                                                                                                                                                           |
| ------------------------------------ | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node/no-process-env`                | `src/mastra/index.ts`, `src/lib/config/**` | The config boundary is where env vars are read and validated                                                                                                                  |
| `security/detect-non-literal-regexp` | `.archgate/adrs/*.rules.ts`                | Archgate rule files build regexes from hard-coded constants, never from untrusted input                                                                                       |
| `sonarjs/no-duplicate-string`        | `oracles/**/*.oracle.ts`                   | `@tanstack/oracles` requires a literal `owns` list on every `oracleProperty`, and each law is its own property ([GEN-006](./GEN-006-oracle-testing-with-tanstack-oracles.md)) |

Adding a scope means amending this table and `APPROVED_OVERRIDES` in the companion rules file.

**Admission criteria** for any new rule, native or external:

1. It maps to a failure mode with cited evidence.
2. It is proven to fire under oxlint `jsPlugins` with a deliberate violation, run from the project config.
3. Its hit count on the current code is measured. Each hit is fixed, or the rule gets a scoped, commented override per [GEN-003](./GEN-003-lint-suppression-policy.md).

Rejected after verification:

- `ai-guard/no-placeholder-implementation` and `ai-guard/no-insecure-random`: ai-guard skips files whose absolute path contains a `/sandbox/` segment as "non-production". This repository lives under `~/sandbox/`, so both rules are silent locally but would fire in CI. That divergence breaks GEN-002's one-gate-everywhere rule.
- `@eslint-community/eslint-plugin-eslint-comments`: caught 1 of 3 violations under oxlint.
- `require-await`: 17 hits on legitimate `async` Mastra wiring.
- `security/detect-object-injection`: notoriously noisy.

Scope: rule selection and plugin policy. Gate wiring is [GEN-002](./GEN-002-typescript-code-harness.md). Suppression handling is [GEN-003](./GEN-003-lint-suppression-policy.md).

## Do's and Don'ts

### Do

- **DO** fix the code when one of these rules fires. The message names the risk.
- **DO** add a new rule only after it passes all three admission criteria, and record its failure mode next to it in `.oxlintrc.json`.
- **DO** pin external plugins with `bun add -d --exact <pkg>@<version>` and list them in `jsPlugins` by package name.
- **DO** enable each external rule individually under `rules`. oxlint cannot consume an ESLint `configs.recommended` preset.
- **DO** read environment variables only in `src/mastra/index.ts` or `src/lib/config/`.
- **DO** prefer configuring a rule (e.g. `no-secrets` `ignoreContent`) over inline suppression when a false-positive pattern recurs.

### Don't

- **DON'T** downgrade any listed rule to `"warn"` or `"off"` globally (GEN-002 forbids `"warn"` anyway).
- **DON'T** use version ranges (`^`, `~`) for the six plugins.
- **DON'T** add an ESLint plugin without running a deliberate-violation probe against the project config.
- **DON'T** run the `eslint` CLI or add an `eslint.config.*` file. Plugins run only inside oxlint ([GEN-002](./GEN-002-typescript-code-harness.md)).
- **DON'T** re-add `ai-guard/no-placeholder-implementation` or `ai-guard/no-insecure-random` unless the repository moves out of a `/sandbox/` path or upstream changes its path classification.

## Consequences

### Positive

- **Evidence-driven coverage:** every rule traces to a measured failure mode, not to taste.
- **Security baseline:** hardcoded credentials, ReDoS regexes, and shell execution fail the gate at edit time.
- **Less duplication:** identical functions and repeated literals are flagged before review.
- **Honest tests:** assertion-less and tautological tests fail lint, which complements GEN-004.
- **One toolchain:** ESLint ecosystem rules without a second linter or config.
- **Verified, not assumed:** each rule was proven to fire from the project config; two that silently didn't were rejected.

### Negative

- **Alpha dependency:** oxlint `jsPlugins` is alpha, so plugin behavior under oxlint can differ from ESLint.
- **Transitive ESLint:** the plugins pull `eslint` in as a peer dependency, even though it never runs.
- **Strictness friction:** `strict-boolean-expressions` and `no-unnecessary-condition` require explicit comparisons (`!== undefined`).
- **Lint time:** six JS plugins add roughly a second to a full run.

### Risks

- **A plugin silently stops firing after an oxlint or plugin upgrade.** **Mitigation:** exact pins, so upgrades happen only in dedicated PRs that re-run the deliberate-violation probe (admission criterion 2).
- **Path- or environment-dependent rule behavior** (the ai-guard `/sandbox/` case). **Mitigation:** probes run from the real project path, and CI and local use the same config; any rule whose local and CI results can differ is rejected.
- **False positives push agents toward suppressions.** **Mitigation:** prefer rule options or scoped `overrides` with a comment; GEN-003 requires every inline disable to carry a reason.

## Compliance and Enforcement

### Automated enforcement

- `GEN-005-lint-rules-against-vibe-coding-failure-modes.rules.ts`:
  - `required-rules-enabled`: every rule in the Decision table is set to `"error"` in `.oxlintrc.json`.
  - `overrides-within-approved-scope`: no `overrides` entry turns a listed rule off outside the approved scoped overrides above.
  - `plugins-registered-and-pinned`: each approved plugin is listed in `jsPlugins` and pinned to an exact version in `package.json`.
- `bun run lint` (inside `bun run validate`, the hooks, and CI) runs the rules themselves.

### Manual enforcement

Reviewers MUST verify that a PR adding a rule or plugin shows the deliberate-violation probe output and the measured hit count. A PR weakening a listed rule requires an amendment to this ADR.

### Exceptions

Scoped overrides follow [GEN-003](./GEN-003-lint-suppression-policy.md). Removing a listed rule requires lead architect approval and an update to this ADR.

## References

- [TypeScript Code Harness](./GEN-002-typescript-code-harness.md)
- [Lint Suppression Policy](./GEN-003-lint-suppression-policy.md)
- [Test Strategy for Agent-Driven Development](./GEN-004-test-strategy-for-agent-driven-development.md)
- [Oracle Testing with TanStack Oracles](./GEN-006-oracle-testing-with-tanstack-oracles.md)
- [Mastra Boundary Schemas](./BE-001-mastra-boundary-schemas.md)
- `LINT-PLAN.md` (research, compatibility tests, and measurements behind this ADR)
- [Vibe-coded app security audit (arXiv 2606.23130)](https://arxiv.org/html/2606.23130) · [SUSVIBES](https://proceedings.mlr.press/v306/zhao26ax.html) · [AI-introduced technical debt (arXiv 2603.28592)](https://arxiv.org/html/2603.28592)
- [Oxlint JS plugins](https://oxc.rs/docs/guide/usage/linter/js-plugins.html) · [SonarJS](https://github.com/SonarSource/SonarJS) · [eslint-plugin-security](https://github.com/eslint-community/eslint-plugin-security) · [eslint-plugin-regexp](https://github.com/ota-meshi/eslint-plugin-regexp) · [eslint-plugin-no-secrets](https://github.com/nickdeis/eslint-plugin-no-secrets) · [eslint-plugin-ai-guard](https://github.com/ai-guard-dev/eslint-plugin-ai-guard)

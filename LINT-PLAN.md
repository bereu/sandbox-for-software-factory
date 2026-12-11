# PLAN: Lint Against Vibe-Coding Failure Modes

Goal: catch the mistakes AI-generated ("vibe-coded") code is known to make, using **existing** lint rules only — oxlint's built-in plugins plus published ESLint plugins loaded through oxlint `jsPlugins`. No new custom rules.

Status: **implemented 2026-12-11** as [ADR GEN-005](./.archgate/adrs/GEN-005-lint-rules-against-vibe-coding-failure-modes.md), with the GEN-002 amendment allowing ESLint plugins run by oxlint. Phases A, B, and C are applied. Phase D added `sonarjs/cognitive-complexity` but kept `max-lines-per-function`; dropping it is still an open decision.

Changes after implementation-time verification from the real project path:

- `ai-guard/no-placeholder-implementation` and `ai-guard/no-insecure-random` were **dropped**. ai-guard treats any file whose absolute path contains `/sandbox/` as non-production; this repo lives in `~/sandbox/`, so both rules are silent locally but would fire in CI.
- `no-secrets` got `ignoreContent: "^[A-Za-z]+$"` because of a camelCase false positive.
- `node/no-process-env` is off only at the config boundary (`src/mastra/index.ts`, `src/lib/config/**`).

The compatibility and noise claims below were measured 2026-12-11 with oxlint 1.97.0, in a scratch directory (`/tmp/oxlint-compat`) and with read-only runs against this repo.

## 1. What vibe coding gets wrong (research)

| #   | Problem                                                                                       | Evidence                                                                                                                                                                                                                                                                                                                                                                                          |
| --- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | **Insecure code**: injection, hardcoded credentials, unsafe regex, shell exec                 | 91% of 200 audited vibe-coded apps had a vulnerability, ~66% Critical/High ([arXiv 2606.23130](https://arxiv.org/html/2606.23130)); best agent was 57% correct but 11.8% secure ([SUSVIBES](https://proceedings.mlr.press/v306/zhao26ax.html)); hardcoded credentials and missing input validation are recurring flaws ([Springer](https://link.springer.com/article/10.1007/s43681-026-01203-2)) |
| P2  | **Code smells and duplication**                                                               | Smells are 89.3% of ~484k AI-introduced issues, 22.7% survive to latest version ([arXiv 2603.28592](https://arxiv.org/html/2603.28592)); agent PRs significantly more redundant than human PRs ([ACM](https://dl.acm.org/doi/full/10.1145/3793302.3793622))                                                                                                                                       |
| P3  | **Swallowed or mishandled errors**                                                            | Improper exception handling is part of the API-knowledge hallucinations ([ACM](https://dl.acm.org/doi/full/10.1145/3728894))                                                                                                                                                                                                                                                                      |
| P4  | **Hallucinated APIs and imports**                                                             | 20.4% of repo-level hallucinations are API knowledge conflicts ([ACM](https://dl.acm.org/doi/full/10.1145/3728894))                                                                                                                                                                                                                                                                               |
| P5  | **Async mistakes** (floating promises)                                                        | Top-cited rule family for agent code ([agent-starter](https://github.com/sneg55/agent-starter))                                                                                                                                                                                                                                                                                                   |
| P6  | **Type bypasses** (`any`, unchecked casts)                                                    | Same source                                                                                                                                                                                                                                                                                                                                                                                       |
| P7  | **Placeholder and stub code** (`TODO`, `throw new Error("Not implemented")`, empty functions) | [eslint-plugin-ai-guard](https://github.com/ai-guard-dev/eslint-plugin-ai-guard)                                                                                                                                                                                                                                                                                                                  |
| P8  | **Hollow tests** (no or tautological assertions)                                              | Agents reach high coverage while asserting nothing ([ainativesoftware.engineering](https://ainativesoftware.engineering/harness))                                                                                                                                                                                                                                                                 |
| P9  | **Complexity, and fragmentation caused by line caps**                                         | Line caps push agents into single-use helpers; cognitive complexity is the better signal ([agent-starter](https://github.com/sneg55/agent-starter))                                                                                                                                                                                                                                               |
| P10 | **Suppression abuse**                                                                         | Agents silence the gate instead of fixing the code                                                                                                                                                                                                                                                                                                                                                |

## 2. Coverage today

| Problem | Already covered by                                                                                      | Gap                                                            |
| ------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| P1      | `no-eval`, `typescript/no-implied-eval`                                                                 | ReDoS regex, hardcoded secrets/IPs, shell exec, `new Function` |
| P2      | `eslint/complexity` (cyclomatic)                                                                        | Duplicate functions and strings                                |
| P3      | `no-useless-catch`                                                                                      | Empty `catch`, unused error, non-`Error` throws                |
| P4      | `tsc` (unresolved modules) + `knip` (unlisted deps)                                                     | **None** — no lint change needed                               |
| P5      | `no-floating-promises`, `no-misused-promises`, `no-await-in-loop`                                       | `return-await`                                                 |
| P6      | `no-explicit-any`, `no-unsafe-*`, `no-unsafe-type-assertion`                                            | Truthiness bugs (`strict-boolean-expressions`)                 |
| P7      | —                                                                                                       | `TODO`/`FIXME`, empty functions, "not implemented" stubs       |
| P8      | Coverage floor, `GEN-004` rules                                                                         | Assertion-less and tautological tests                          |
| P9      | `complexity` 10, `max-depth` 3, `max-params` 3, `max-lines-per-function` 60                             | Cognitive complexity                                           |
| P10     | `unicorn/no-abusive-eslint-disable`, `reportUnusedDisableDirectives`, `archgate/require-disable-reason` | None                                                           |

## 3. Plugin evaluation (tested under oxlint `jsPlugins`)

| Plugin                                                                                                               | Downloads/week | Last publish | Rules tested → fired under oxlint                                                                                                                                                | Verdict                                                               |
| -------------------------------------------------------------------------------------------------------------------- | -------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| [eslint-plugin-sonarjs](https://github.com/SonarSource/SonarJS)                                                      | 6.87M          | 2026-11-25   | 6/6: `cognitive-complexity`, `no-hardcoded-passwords`, `no-hardcoded-ip`, `os-command`, `no-identical-functions`, `no-duplicate-string`                                          | **Adopt** (cherry-picked rules)                                       |
| [eslint-plugin-security](https://github.com/eslint-community/eslint-plugin-security)                                 | 5.88M          | 2026-10-30   | 2/2: `detect-unsafe-regex`, `detect-child-process`                                                                                                                               | **Adopt** 3 rules; skip `detect-object-injection` (notoriously noisy) |
| [eslint-plugin-regexp](https://github.com/ota-meshi/eslint-plugin-regexp)                                            | 4.48M          | 2026-11-01   | 1/1: `no-super-linear-backtracking`                                                                                                                                              | **Adopt**                                                             |
| [eslint-plugin-no-secrets](https://github.com/nickdeis/eslint-plugin-no-secrets)                                     | 401k           | 2026-03-06   | 1/1: `no-secrets` (entropy-based)                                                                                                                                                | **Adopt**                                                             |
| [eslint-plugin-ai-guard](https://github.com/ai-guard-dev/eslint-plugin-ai-guard)                                     | 29k            | 2026-12-05   | 5/6: `no-placeholder-implementation`, `no-catch-without-use`, `no-insecure-random`, `no-assertionless-test`, `no-tautological-assertion` fired; `no-silent-fallback` did **not** | **Adopt the 5**, pin the version (young project)                      |
| [@eslint-community/eslint-plugin-eslint-comments](https://github.com/eslint-community/eslint-plugin-eslint-comments) | 4.95M          | 2026-09-12   | 1/3: ignores `oxlint-disable` and unlimited disables under oxlint                                                                                                                | **Reject**; keep the existing P10 rules                               |

All adopted plugins together lint `src/` in about 1.1s and report **0 findings on current code**.

## 4. Rule plan

### Phase A: native oxlint rules that are currently off (0 hits today)

Each of these produced no findings on the current repo, so enabling them only prevents future mistakes.

| Rule                                                          | Problem                                                        |
| ------------------------------------------------------------- | -------------------------------------------------------------- |
| `eqeqeq`                                                      | P6: loose-equality bugs                                        |
| `no-empty`                                                    | P3: empty `catch {}` swallows errors                           |
| `no-empty-function`                                           | P7: stub functions                                             |
| `no-new-func`                                                 | P1: `eval` equivalent                                          |
| `typescript/only-throw-error`, `prefer-promise-reject-errors` | P3: throwing non-`Error`s loses the stack                      |
| `no-warning-comments` (terms `todo`, `fixme`, `xxx`)          | P7: placeholder code                                           |
| `typescript/no-unnecessary-condition`                         | P6: dead branches from wrong type assumptions                  |
| `typescript/return-await`                                     | P5                                                             |
| `typescript/explicit-module-boundary-types`                   | P6: exported API is typed on purpose, not inferred by accident |
| `no-param-reassign`, `no-duplicate-imports`                   | P2                                                             |

Also add `node` to `plugins` and evaluate `node/no-process-env`. Its result was not measured: `node/*` rules are inert while the `node` plugin is off. `src/mastra/index.ts` would need an override, since it is the env boundary.

### Phase B: `typescript/strict-boolean-expressions` (P6)

2 hits today, both truthiness checks on strings. Fix them, then enable the rule.

### Phase C: external plugins (requires a GEN-002 amendment first, see §6)

- P1: `sonarjs/no-hardcoded-passwords`, `sonarjs/no-hardcoded-ip`, `sonarjs/os-command`, `security/detect-unsafe-regex`, `security/detect-child-process`, `security/detect-non-literal-regexp`, `regexp/no-super-linear-backtracking`, `no-secrets/no-secrets`, `ai-guard/no-insecure-random`
- P2: `sonarjs/no-identical-functions`, `sonarjs/no-duplicate-string`
- P3: `ai-guard/no-catch-without-use`
- P7: `ai-guard/no-placeholder-implementation`
- P8 (scoped to `**/*.test.ts`): `ai-guard/no-assertionless-test`, `ai-guard/no-tautological-assertion`
- P9: `sonarjs/cognitive-complexity` at 15

Each rule is listed individually under `rules`. oxlint enables `jsPlugins` rules one at a time; it cannot consume ESLint `configs.recommended` presets. Pin exact plugin versions, because `jsPlugins` is alpha.

### Phase D: rebalance size caps (P9, decision needed)

Research says line caps make agents split code into single-use helpers. Proposal: keep `complexity`, `max-depth`, and `max-lines`; add `sonarjs/cognitive-complexity` at 15; then drop `max-lines-per-function` and relax `max-params` if they keep forcing artificial splits.

## 5. Deliberately not adopted

- **`require-await`** (eslint and typescript variants): 17 hits today, almost all legitimate `async` Mastra wiring. The dangerous case is already caught by `no-floating-promises`.
- **Whole `pedantic`/`style`/`restriction` categories**: too broad. Cherry-pick rules instead.
- **`security/detect-object-injection`**: flags almost every bracket access.
- **ai-guard web rules** (`require-auth-middleware`, `require-authz-check`, `no-permissive-cors`, `no-unsanitized-html`, `no-sql-string-concat`): there are no HTTP handlers or SQL yet. Revisit when the Slack/Linear webhooks and Postgres code (now mentioned in `CLAUDE.md`) land.
- **`ai-guard/no-silent-fallback`**: it did not fire on a `catch { return 0; }` probe. Unverified, so unusable.
- **eslint-comments plugin**: half-works under oxlint (§3).

## 6. Prerequisites and gaps lint cannot close

1. **ADR conflict (blocker)**: [GEN-002](./.archgate/adrs/GEN-002-typescript-code-harness.md) says "DON'T add ESLint". Every plugin above declares `eslint` as a peer dependency, and Bun installed `eslint@10.16.0` transitively. Phase C requires amending GEN-002 (via `archgate:adr-author`): allow `eslint-plugin-*` packages executed by oxlint `jsPlugins`, and keep forbidding running the `eslint` CLI.
2. **Credentials inside connection strings**: `src/mastra/index.ts` now defaults `DATABASE_URL` to `postgresql://postgres:postgres@localhost:5432/mastra`. None of the plugins flagged it (no `password` variable name, low entropy). This needs secret scanning such as gitleaks in lefthook/CI, or moving the default into `.env.example`. It is outside lint.
3. **Broken access control and logic errors** (the largest P1 category): lint cannot see them. Tests (GEN-004) and review cover them.
4. **Verify before rollout**: that knip counts `jsPlugins` packages as used dependencies, and the per-file latency of the edit-time hook with the plugins loaded.

## 7. Decisions and remaining question

- **Resolved**: the GEN-002 amendment is done (ESLint plugins allowed only through oxlint `jsPlugins`), knip accepts the `jsPlugins` packages as used, and the edit-time hook takes ~1.0 s per file with the plugins vs ~0.4 s without (measured).
- **Resolved**: ai-guard is adopted, pinned to 1.4.10, with only its 3 verified rules.
- **Open**: Phase D, whether to drop `max-lines-per-function` now that `sonarjs/cognitive-complexity` is in place. Both currently run.

## Sources

- [Vibe-coded app security audit (arXiv 2606.23130)](https://arxiv.org/html/2606.23130)
- [SUSVIBES benchmark (PMLR)](https://proceedings.mlr.press/v306/zhao26ax.html)
- [Vibe coding state of the art (arXiv 2608.20446)](https://arxiv.org/html/2608.20446)
- [Vibe coding grey-literature review (ICSE-SEIP)](https://dl.acm.org/doi/10.1145/3786583.3786866)
- [Security flaws in AI code, 44-study synthesis (Springer)](https://link.springer.com/article/10.1007/s43681-026-01203-2)
- [AI-introduced technical debt at scale (arXiv 2603.28592)](https://arxiv.org/html/2603.28592)
- [Repository-level hallucination taxonomy (ACM)](https://dl.acm.org/doi/full/10.1145/3728894)
- [Redundancy in agent PRs (ACM)](https://dl.acm.org/doi/full/10.1145/3793302.3793622)
- [Lint rules for AI agents (agent-starter)](https://github.com/sneg55/agent-starter)
- [NeoLabHQ agent-eslint-config](https://github.com/NeoLabHQ/agent-eslint-config)
- [SonarJS vs Interlace security benchmark](https://ofriperetz.dev/articles/benchmark-sonarjs-vs-interlace)
- [Sensors for coding agents (Martin Fowler)](https://martinfowler.com/articles/sensors-for-coding-agents.html)
- [Oxlint JS plugins](https://oxc.rs/docs/guide/usage/linter/js-plugins.html)

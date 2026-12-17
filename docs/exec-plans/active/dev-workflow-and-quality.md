# PLAN: Development Workflow, Spec Management, and Test Quality

Status: in progress (2026-12-17). Code: `WQ`. Slices W0–W6 are built and green locally; done when CI runs green on a PR (W5/W6 CI jobs) and the AC list below stays proven. Builds on [IMPLEMENTATION.md](../../../IMPLEMENTATION.md) (test-quality gates) and the ADRs it cites. The L5 eval lane is owned by [agent-layer.md](./agent-layer.md) (slice C8) and is only referenced here.

## 1. Findings

**Product fit.** The product is a Software Factory: chat agents in Slack and Linear, plus a coding agent in a Cloud Run Job that opens PRs (OVERVIEW.md). Most code here is written by agents, and the factory itself will run this same loop on other repositories, so the workflow must be machine-checkable, not reviewer-dependent.

**What exists.** Phase 0 (harness) is done: `bun run validate` (oxfmt → tsc → type-aware oxlint → knip → `bun test` at 90% coverage → Vitest oracles → `archgate check`) runs at edit time, at Stop, on pre-push, and in CI. 16 binding ADRs. Exec plans in `docs/exec-plans/active/` with a Slices table and a one-line "Done when". Oracle skills, the archgate developer agent, and user-level Planner/Executer/Validator agents.

**Gaps.**

1. No acceptance-criteria format. "Done when" is one line, and nothing links a criterion to the test, oracle law, or eval case that proves it.
2. No `docs/exec-plans/completed/`, no plan template, no decision log.
3. A tautological or weakened test still passes every gate: diff coverage, mutation testing, and the test-integrity check (IMPLEMENTATION.md steps 4–6) are not built.
4. No independent verifier: the agent that writes the code also declares it done.
5. The L5 eval lane does not exist yet (agent-layer C8).

**Best practice, filtered for this repo.**

| Source                                          | Takeaway                                                                                    | Adopt?                                                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Claude Code best practices                      | Explore → plan → code → verify; give the agent a pass/fail check; a separate verifier agent | Yes, already mostly in place; add the verifier                                                                |
| OpenAI harness engineering                      | Short `AGENTS.md`/`CLAUDE.md` as a map; exec plans active/completed with a decision log     | Yes, add `completed/` and the decision log                                                                    |
| Böckeler (martinfowler.com)                     | Feedforward guides + feedback sensors; write error messages as fix instructions             | Yes, already the pattern in `*.rules.ts`                                                                      |
| Spec-driven tools (Spec Kit, Kiro, Tessl, BMAD) | Requirements → design → tasks with EARS / Given-When-Then; Radar "Assess"; waterfall risk   | Take the formats only (Gherkin scenarios with IDs and an intent block, proven by `bun test`), not a framework |
| Mutation testing, diff coverage                 | Coverage is the floor; mutation score is the signal; gate the diff, not the repo            | Yes, IMPLEMENTATION.md §4.2–4.3                                                                               |
| Test-weakening defenses                         | Prompt rules fail; layer edit-time hooks, a CI diff check, and CODEOWNERS                   | Yes, IMPLEMENTATION.md §4.4 plus a `PreToolUse` hook                                                          |
| Langfuse eval guidance                          | Datasets from traces, deterministic scorers first, validate LLM-as-judge, gate on averages  | Yes, through agent-layer C8                                                                                   |

Sources: [Claude Code best practices](https://code.claude.com/docs/en/best-practices) · [OpenAI harness engineering](https://openai.com/index/harness-engineering) · [Codex exec plans](https://developers.openai.com/cookbook/articles/codex_exec_plans) · [Böckeler: harness engineering](https://martinfowler.com/articles/exploring-gen-ai/harness-engineering.html) · [SDD tools](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html) · [Thoughtworks Radar: SDD](https://www.thoughtworks.com/en-us/radar/techniques/spec-driven-development) · [SDD criticism](https://marmelab.com/blog/2025/11/12/spec-driven-development-waterfall-strikes-back.html) · [StrykerJS config](https://stryker-mutator.io/docs/stryker-js/configuration) · [Stryker Bun issue #4439](https://github.com/stryker-mutator/stryker-js/issues/4439) · [Langfuse experiments in CI](https://langfuse.com/docs/evaluation/experiments/experiments-ci-cd)

## 2. Development workflow

One loop for humans, Claude Code sessions, and (later) the factory's own coding agent:

| Step        | What happens                                                                                                        | Tool / artifact                                                   | Gate                         |
| ----------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------- |
| 1 Explore   | Read ADRs (`archgate review-context`), the plan, and the code. Probe real behavior with small scripts               | archgate developer agent, `oracles-explore`                       | none                         |
| 2 Spec      | Write or extend an exec plan (slices, decision log) and its Gherkin feature: intent, then one scenario per behavior | `docs/exec-plans/active/<plan>.md`, `specs/<area>/<plan>.feature` | human approves the scenarios |
| 3 Red       | Write the proving check per scenario first: a test named `<ID>: …`, an oracle law, or an eval case. Commit red      | `bun test`, `oracles-design`, `evals/`                            | `bun run test:specs`         |
| 4 Implement | Smallest change that turns the checks green                                                                         | edit-time oxlint hook                                             | per-edit lint                |
| 5 Verify    | `bun run validate`; mutation on changed files; a verifier subagent that did not write the code tries to refute      | Stop hook, `test:mutate:changed`, `.claude/agents/verifier.md`    | Stop hook blocks until green |
| 6 PR        | CI runs the fast lane plus diff coverage, test integrity, mutation on changed files; evals on agent paths           | GitHub Actions, CODEOWNERS                                        | required checks              |
| 7 Capture   | Move the plan to `completed/`; recurring mistakes become ADR rules                                                  | `archgate:quality-manager`, `archgate:adr-author`                 | `archgate check`             |

Small fixes skip step 2's plan file but keep step 3: a bug fix starts with a failing test or oracle history.

## 3. Spec management

- **Where:** behavior lives in Gherkin `.feature` files under `specs/<area>/` (ADR GEN-007); the exec plan holds the work (slices, decisions). ADRs hold durable rules.
- **Intent:** every Feature opens with `In order to <value>` / `As a <role>` / `I want <capability>`, then context, and links its plan with `@plan:<name>`.
- **Format:** one `Rule:` per slice; each `Scenario` is declarative Given/When/Then with exactly one ID tag `@<CODE>-<slice>-<n>`.
- **Proof link:** the proof carries the ID: `test("WQ-W3-1: …", …)`, an oracle `law.statement`, or an eval case id. `@manual` scenarios state why in their description.
- **Enforcement:** `bun run test:specs` (`scripts/spec-check.ts`, `@cucumber/gherkin` parser) in `validate`; GEN-007's Archgate rules keep it wired.
- **Decision log:** each plan ends with dated decisions (who, what, why).

## 4. Test quality

| Concern                          | Check                                                                                                                                                                   | Runs                          |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Logic, tools, workflows, agents  | L1–L4 `bun test`, hermetic (GEN-004)                                                                                                                                    | every edit/Stop/push/CI       |
| Laws and invariants of `src/lib` | TanStack Oracles + gap check (GEN-006)                                                                                                                                  | validate; gap check on demand |
| Untested changed lines           | Diff coverage ≥ 90% on changed lines (`bun test --coverage-reporter=lcov` + diff-cover)                                                                                 | PR CI                         |
| Tests that assert nothing        | StrykerJS on changed files (`command` runner, `bun test`); full run nightly; ratcheted `break`                                                                          | PR CI (changed), nightly      |
| Agent weakening tests            | `PreToolUse` hook: an edit that removes `expect(` or adds `.skip`/`.only` to a test needs a human; CI `test:integrity` script vs base branch; CODEOWNERS on test config | edit time, PR CI              |
| Agent behavior with a real model | L5 Langfuse dataset experiments, `bun run eval` (agent-layer C8, OBS-001)                                                                                               | path-filtered PRs, nightly    |
| Verification bias                | Verifier subagent with only the plan and the diff                                                                                                                       | Stop of a plan slice          |

## 5. Rollout

Each slice ends green on `bun run validate`.

| #   | Slice                                                                                          | Files                                                                                                     | Status                  |
| --- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------- |
| W0  | Bun 1.2.17 → 1.4.5, randomized test order                                                      | `.github/workflows/ci.yml`, `package.json`                                                                | ✅                      |
| W1  | Plan template, `completed/`, decision log; ADR GEN-007; BDD specs with intent and `test:specs` | `docs/exec-plans/TEMPLATE.md`, `specs/`, `scripts/spec-check.ts`, `.archgate/adrs/GEN-007-*`              | ✅                      |
| W2  | Verifier subagent; the workflow map in `CLAUDE.md`                                             | `.claude/agents/verifier.md`, `CLAUDE.md`                                                                 | ✅                      |
| W3  | lcov + diff coverage in `validate`                                                             | `bunfig.toml`, `scripts/diff-coverage.ts`, `package.json`                                                 | ✅                      |
| W4  | Test integrity script, `PreToolUse` guard, CODEOWNERS                                          | `scripts/test-integrity.ts`, `scripts/guard-test-edits.ts`, `.claude/settings.json`, `.github/CODEOWNERS` | ✅                      |
| W5  | StrykerJS (bun runner): changed files per PR, full nightly; `break` 65                         | `stryker.config.json`, `scripts/mutate-changed.ts`, `.github/workflows/{ci,nightly}.yml`                  | ✅ locally; CI unproven |
| W6  | GEN-004: gates promoted from planned to MUST, with rules                                       | `.archgate/adrs/GEN-004-*`                                                                                | ✅                      |
| —   | L5 eval lane                                                                                   | owned by agent-layer C8                                                                                   | —                       |

## 6. Behavior

Specified in [`specs/dev-workflow/quality-gates.feature`](../../../specs/dev-workflow/quality-gates.feature) (`@plan:dev-workflow-and-quality`, code `WQ`): one `Rule:` per slice, every scenario proven by the test carrying its ID.

## 7. Open questions

1. Does the CI `mutation` job stay under 10 minutes as the suite grows? Owner: bereu; measure on the first 10 PRs.
2. Branch protection: make `validate` and `mutation` required checks on `main` (GitHub settings, not in the repo). Owner: bereu.

## 8. Decision log

- 2026-12-17, bereu: No spec-driven framework (Spec Kit, Kiro, Tessl, BMAD). Exec plans + ADRs already cover it; adopt EARS ACs with IDs only (ADR GEN-007). Reason: Radar "Assess", review cost, and duplicated sources of truth.
- 2026-12-17, bereu: Replace EARS with BDD. Specs are Gherkin `.feature` files under `specs/`, each with an `In order to / As a / I want` intent and a `@plan:` link, parsed by `@cucumber/gherkin` and proven by `bun test` (no Cucumber runner). This plan's 17 ACs moved to `specs/dev-workflow/quality-gates.feature` with the same IDs; `WQ-W1-4`, `WQ-W1-5`, `WQ-W6-2` were added for the new checks. Reason: standard format with editor support, and a place for intent; a third test runner would break GEN-002/GEN-004.
- 2026-12-17, bereu: Build all of W1–W6 now; upgrade Bun now; CODEOWNERS `bereu`; mutation on changed files per PR plus a nightly full run.
- 2026-12-17: Bun upgraded to 1.4.5, the latest, not 1.3.x: `@hughescr/stryker-bun-runner` 1.8.3 needs Bun ≥ 1.4.0.
- 2026-12-17: Diff coverage is an in-repo Bun script, not `pipx run diff-cover` (IMPLEMENTATION.md §4.2). Reason: the same gate runs locally, at Stop, and in CI; it is unit-tested; no Python.
- 2026-12-17: Stryker uses `@hughescr/stryker-bun-runner` (per-test coverage) instead of the `command` runner. Reason: the command runner reruns the whole suite per mutant. The full run took 25 s for 270 mutants.
- 2026-12-17: `knip.json` ignores `@hughescr/stryker-bun-runner` and `@stryker-mutator/bun-runner`. Reason: knip's Stryker plugin maps `testRunner: "bun"` to the official package name, which does not exist, and cannot see the runner loaded through `appendPlugins`.
- 2026-12-17: Mutation `break` baseline 65, measured 68.5. Mutants in `src/lib/http-date.ts` that survive `bun test` are killed by the oracle lane (GEN-006 gap check: 23/23), which Stryker does not run.
- 2026-12-17: `--allow-fewer-expects` is a human's waiver through the `tests-reviewed` PR label (`validate:tests-reviewed`); agents never pass it.

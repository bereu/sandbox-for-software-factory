# IMPLEMENTATION: Automated Test Quality for Vibe Coding

Goal: AI agents open far more PRs than humans can review in detail. The tests, not the reviewers, have to carry code quality. Every PR must be checked by machines for two things:

1. **The code is tested.** Changed lines are executed by tests.
2. **The tests are real.** They catch bugs, are not weakened, and were not changed just to go green.

This document covers testing only. The static harness (types, lint, format, knip, hooks) is in `PLAN.md` and is mostly in place already: `bun test`, a 90% coverage floor in `bunfig.toml`, the oxlint PostToolUse hook, and lefthook installed but not configured yet.

## 1. How tests fail under vibe coding

| Failure mode                                                                     | Why coverage alone misses it              | Countermeasure (section)               |
| -------------------------------------------------------------------------------- | ----------------------------------------- | -------------------------------------- |
| Tautological tests: the agent writes the code, then a test that mirrors it       | Lines run, nothing meaningful is asserted | Mutation testing (4.3)                 |
| Assertion-free or weak tests (`toBeDefined`, `not.toThrow`)                      | Lines run                                 | Mutation testing, `expect-expect` lint |
| The agent "fixes" a red test by editing it, skipping it, or lowering a threshold | Coverage may even rise                    | Test-integrity gate (4.4), CODEOWNERS  |
| A new file has no tests, but the global coverage average still passes            | The global number hides it                | Diff coverage (4.2)                    |
| Over-mocking: everything is mocked, so tests prove nothing                       | Lines run                                 | Layer rules (3) and mutation testing   |
| Flaky or order-dependent tests, so people learn to re-run until green            | n/a                                       | Randomized order and rerun in CI (4.1) |
| Nondeterministic LLM behavior (prompt or model changes) breaks agents quietly    | Unit tests mock the model                 | Eval lane with Mastra scorers (4.5)    |

## 2. Principles

1. **Measure test effectiveness, not test volume.** Coverage is the floor and mutation score is the real signal.
2. **Gate the diff, not the repo.** Per-PR checks look at changed lines and files. That keeps them fast and fair for small PRs and lets the whole repo improve over time.
3. **Tests are a protected artifact.** Code and the tests that judge it should not be weakened in the same unattended change. Weakening anything needs a human.
4. **Deterministic gates block; nondeterministic signals advise.** LLM evals and AI test reviews never block a merge by themselves until they have proven stable.
5. **Ratchet.** Thresholds only go up (already a rule in `bunfig.toml`).
6. **Same gate everywhere.** Claude hooks, lefthook, and CI run the same `bun run` scripts, so "passes locally" means "passes in CI".

## 3. Test layers for this repo (Mastra on Bun)

| Layer                      | Target                                                        | How                                                                                                                                 | Real network or LLM? | Runs                                                    |
| -------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------- |
| L1 Unit (pure logic)       | `src/lib/**`: parsing, mapping, Zod schemas                   | `bun test`, `spyOn(globalThis, "fetch")` as in `open-meteo.test.ts`. Optional: `fast-check` property tests for parsers              | No                   | Every PR (blocking)                                     |
| L2 Tool                    | `createTool` (for example `weatherTool`)                      | Call `tool.execute(...)` with stubbed I/O and assert the output satisfies `outputSchema`                                            | No                   | Every PR (blocking)                                     |
| L3 Workflow                | `createWorkflow`                                              | `mastra.getWorkflow(id).createRun()` then `run.start({ inputData })`; assert `result.status` and step outputs; mock fetch and model | No                   | Every PR (blocking)                                     |
| L4 Agent wiring            | Agent with a mock model: tool selection, instructions, memory | `createMockModel` from `@mastra/core/test-utils/llm-mock` (exported in `@mastra/core` 1.89) passed as `model`                       | No                   | Every PR (blocking)                                     |
| L5 Eval (behavior quality) | Real model on golden inputs                                   | Langfuse dataset experiments via `bun run eval` (OVERVIEW.md D12, §3.3), with code scorers and Langfuse LLM-as-judge evaluators     | Yes (costs money)    | Path-filtered PRs and nightly (advisory, then blocking) |

Rules:

- L1–L4 must be hermetic: no real network, no real LLM, no shared DB file. Use an in-memory LibSQL (`file::memory:` or a temp file) when storage is needed.
- Mock only at process boundaries (`fetch`, the model, storage). Never mock the module under test or its pure helpers.
- Keep tests next to the code they cover (`*.test.ts`). L5 eval code lives in `evals/` and runs only through `bun run eval`, never through `bun test`, so it cannot run by accident in the fast lane.

## 4. Automated gates

### 4.1 Fast lane: every PR, blocking (target under 3 minutes)

`bun run validate` (from `PLAN.md`) plus test hardening.

`bunfig.toml` additions:

```toml
[test]
coverage = true
coverageSkipTestFiles = true
coverageThreshold = { lines = 0.9, functions = 0.9 }
coverageReporter = ["text", "lcov"] # lcov feeds diff coverage
coverageDir = "coverage"
randomize = true # catch order dependence; verify the installed Bun supports it (repo is on 1.2.17), upgrade if not
```

CI also runs `bun test --rerun-each 3` on changed test files only, so a flaky new test fails before it is merged.

### 4.2 Diff coverage: every PR, blocking

The global 90% average can hide an untested new file. Gate the changed lines too:

```bash
bun test                                    # writes coverage/lcov.info
pipx run diff-cover coverage/lcov.info --compare-branch=origin/main --fail-under=90
```

`diff-cover` reads LCov and compares it with `git diff`. It is a CI-only Python tool, so there is no new npm dependency.

### 4.3 Mutation testing: changed files on every PR, full run nightly

Mutation testing is the main defense against tautological, AI-written tests. Stryker makes small changes to the code (flips `>` to `>=`, removes calls, and so on). If the tests still pass, they were not checking that behavior.

- Tool: StrykerJS (`@stryker-mutator/core`, dev dependency).
- Runner: there is no official Bun plugin, so use the built-in `command` runner (`bun test`). Trade-off: no per-test coverage analysis, so every mutant runs the whole suite. That is acceptable while the suite runs in milliseconds. Revisit if mutation runs pass 10 minutes.
- PR scope: `--mutate` only the changed files under `src/` (computed from `git diff --name-only origin/main...HEAD`). Cache `reports/stryker-incremental.json` with `--incremental`.
- Threshold: `thresholds.break` starts at the current measured score and is ratcheted up toward 80. Note: Stryker fails only on the overall score below `break`, not on "new surviving mutant", so the score on changed files is the gate.

`stryker.config.json` (sketch):

```json
{
  "testRunner": "command",
  "commandRunner": { "command": "bun test --coverage=false" },
  "mutate": ["src/**/*.ts", "!src/**/*.test.ts", "!src/mastra/index.ts"],
  "incremental": true,
  "thresholds": { "high": 80, "low": 60, "break": 60 },
  "reporters": ["clear-text", "progress", "html"]
}
```

Agent feedback loop: the surviving-mutant report (file, line, mutation) is a direct prompt such as "add a test that kills this mutant". Feed it back to the coding agent automatically (4.6).

### 4.4 Test-integrity gate: every PR, blocking

A small Bun script `scripts/check-test-integrity.ts` runs against the base branch and fails when it finds:

1. A deleted `*.test.ts` file whose source file still exists.
2. A test file with fewer `expect(` calls than before, if source in the same PR also changed (count heuristic). Adding the `tests-reviewed` label overrides it.
3. Added `.only`, `.skip`, `.todo`, or `test.if(false)`. Also enable lint rules for this: `jest/no-focused-tests`, `jest/no-disabled-tests`, and `jest/expect-expect`. These rules exist in the installed oxlint schema. Add a failing fixture to confirm they detect `bun:test` imports. If they do not, add the check to `.archgate/lint/oxlint.js` as `archgate/no-skipped-tests`.
4. A lowered value in `bunfig.toml` `coverageThreshold`, the Stryker `thresholds.break`, or a removed or downgraded `.oxlintrc.json` rule (ratchet check).
5. A new `oxlint-disable` comment without a reason (planned `archgate/no-unexplained-disable` in `PLAN.md` Phase 5).

Back this up with GitHub `CODEOWNERS`: `bunfig.toml`, `stryker.config.json`, `.oxlintrc.json`, `.archgate/**`, `scripts/check-test-integrity.ts`, and `.github/**` need human approval. Agents can still propose changes to them, but cannot merge them unattended.

### 4.5 Eval lane: LLM behavior, path-filtered and nightly

- Trigger: PRs that touch `src/mastra/agents/**`, `src/mastra/workflows/**`, prompts, model IDs, or `evals/**`, plus a nightly cron.
- Command: `bun run eval` with the model credentials and the Langfuse keys as secrets.
- Content: a Langfuse dataset of 10–30 golden cases per agent, curated from traces, with expected outcomes. Use cheap, deterministic code scorers first. Add Langfuse LLM-as-judge evaluators only for subjective quality.
- Assert thresholds (`result.scores[...] >= x`). Track scores over time through Mastra storage and observability.
- Start as a required-but-advisory check that posts a PR comment with score deltas. After two weeks without flaky failures, make it blocking for agent and prompt paths.

### 4.6 Self-healing loop for the agent (local, before the PR exists)

Most failures should never reach CI.

- Claude `Stop` hook: `bun run validate` (in `PLAN.md` Phase 4). Extend it with the diff-coverage and integrity checks.
- New `bun run test:mutate:changed` script. The agent runs it before it opens a PR, and surviving mutants become its next task.
- Test-first workflow for feature PRs: the `Planner` agent writes GIVEN/WHEN/THEN acceptance tests first and they are committed red. The `Executer` agent implements until they pass. The integrity gate (rule 2) prevents the implementer from weakening those tests.

### 4.7 PR scale: keep the gates cheap

- GitHub branch protection with required checks: `validate`, `diff-coverage`, `mutation-changed`, and `test-integrity`. Turn on the merge queue so checks run against the real merge result when many agent PRs land in parallel.
- `concurrency: { group: pr-${{ github.ref }}, cancel-in-progress: true }` so superseded pushes stop burning CI time.
- Cache `~/.bun/install/cache` and the Stryker incremental file.

## 5. CI sketch (`.github/workflows/ci.yml`)

```yaml
name: ci
on:
  pull_request:
  merge_group:
concurrency: { group: "ci-${{ github.ref }}", cancel-in-progress: true }
jobs:
  quality:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 } # diff-cover and changed-file detection need history
      - uses: oven-sh/setup-bun@v2
      - run: bun install --frozen-lockfile
      - run: bun run validate # format, typecheck, lint, knip, test + coverage, archgate check
      - run: pipx run diff-cover coverage/lcov.info --compare-branch=origin/${{ github.base_ref || 'main' }} --fail-under=90
      - run: bun run test:integrity
      - run: bun run test:mutate:changed
  evals:
    if: contains(github.event.pull_request.labels.*.name, 'run-evals') # or a paths filter job
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v2
      - run: bun install --frozen-lockfile
      - run: bun run eval
        env: { OPENAI_API_KEY: "${{ secrets.OPENAI_API_KEY }}" }
```

Pin action versions when this is implemented. A separate `nightly.yml` runs the full Stryker run plus all evals.

## 6. Implementation steps

Each step ends green on `bun run validate`.

| #   | Step                                                                                                                            | Files                                                                   | Done when                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 1   | Finish `PLAN.md` Phase 4: `validate` script, lefthook pre-push, Claude `Stop` hook                                              | `package.json`, `lefthook.yml`, `.claude/settings.json`                 | An intentional failing test blocks Stop and pre-push                                |
| 2   | Test hardening: lcov reporter, randomize, focused/skip lint rules                                                               | `bunfig.toml`, `.oxlintrc.json`                                         | A `test.only` fixture fails lint                                                    |
| 3   | Fill the L2–L4 gaps: `weatherTool`, `weatherWorkflow` (mock fetch and model), `weatherAgent` wiring with `createMockModel`      | `src/mastra/**/*.test.ts`                                               | Coverage of 90% or more including `src/mastra/**`                                   |
| 4   | Diff coverage in CI                                                                                                             | `.github/workflows/ci.yml`                                              | A PR with an untested new function fails                                            |
| 5   | Test-integrity script and CODEOWNERS                                                                                            | `scripts/check-test-integrity.ts`, `.github/CODEOWNERS`, `package.json` | Fixtures for rules 1–4 each fail                                                    |
| 6   | Stryker: changed files on PRs, full run nightly; baseline the `break` threshold                                                 | `stryker.config.json`, `package.json`, `.github/workflows/*.yml`        | Deleting an assertion in `open-meteo.test.ts` produces a surviving mutant and fails |
| 7   | Eval lane: a Langfuse dataset for `weatherAgent` and a `bun run eval` experiment with a code scorer; nightly plus path-filtered | `evals/**`, `package.json` (`eval` script)                              | Score comment posted on PR; nightly is green                                        |
| 8   | ADR `TEST-001` (via `archgate:adr-author`) that codifies sections 3–4                                                           | `.archgate/adrs/TEST-001-*.md` + `.rules.ts`                            | `archgate check` enforces the rules listed below                                    |

Steps 1–5 are deterministic and cheap, so they come first. Steps 6–7 add cost and are tuned with real numbers.

### ADR TEST-001 (proposed content)

- Decision: test layers L1–L5 as in section 3. Gates as in section 4. Tests are protected artifacts.
- `.rules.ts` checks:
  - every `src/**/*.ts` file (except `index.ts` and type-only files) has a sibling `*.test.ts`;
  - every agent in `src/mastra/agents/` is covered by an experiment in `evals/`;
  - `bunfig.toml` contains `coverageThreshold` with no value below the recorded baseline.
- oxlint (`.archgate/lint/oxlint.js`):
  - `archgate/no-real-model-in-tests`: in `*.test.ts`, an `Agent` must not use a string model ID;
  - `archgate/no-skipped-tests` if the jest rules do not cover `bun:test`.

## 7. Metrics to watch (weekly)

- Mutation score of changed files (trend should go up).
- Diff-coverage failures per 100 PRs (should go down as agents learn the loop).
- Flaky-test rate from `--rerun-each` failures.
- Eval score per agent over time, and score deltas per prompt or model change.
- CI p50/p95 duration. Keep the fast lane under 3 minutes and the mutation lane under 10.

## 8. Rejected or deferred

- **E2E/browser tests**: there is no UI. The Studio is third-party.
- **Snapshot tests for LLM output**: they are brittle and invite "update snapshot" rubber-stamping. Use scorers instead.
- **AI-generated tests as a gate**: an agent may draft tests (4.6), but only the deterministic gates decide. An AI PR reviewer is optional and advisory only.
- **Vitest and Jest**: duplicate `bun test`. Stryker uses the command runner instead.
- **Contract testing (Pact)**: there is no service-to-service API yet. Zod schemas at tool and workflow boundaries cover it.

## 9. Open questions

1. Is there a GitHub remote and are GitHub Actions available? The CI and CODEOWNERS steps depend on it.
2. Eval budget: which model and how many cases nightly? This sets the API cost.
3. Who are the human CODEOWNERS for test and config files?
4. Initial mutation `break`: measure first (recommended), or start at 60?

## Sources

- Langfuse: [Experiments in CI/CD](https://langfuse.com/docs/evaluation/experiments/experiments-ci-cd) (L5, per OVERVIEW.md D12)
- Mastra: [Workflow.createRun](https://mastra.ai/reference/workflows/workflow-methods/create-run) · `@mastra/core/test-utils/llm-mock` (verified in `node_modules/@mastra/core` 1.89.0)
- StrykerJS: [configuration (`testRunner: command`, `thresholds`, `mutate`)](https://stryker-mutator.io/docs/stryker-js/configuration) · [incremental mode](https://stryker-mutator.io/docs/stryker-js/incremental)
- Bun: [bunfig `[test]` options (`coverageReporter`, `randomize`, `rerunEach`)](https://bun.com/docs/runtime/bunfig) · [coverage threshold](https://bun.com/docs/guides/test/coverage-threshold)
- [diff-cover](https://github.com/Bachmann1234/diff_cover): LCov input, `--fail-under`, `--compare-branch`
- Harness engineering background: see the `PLAN.md` sources

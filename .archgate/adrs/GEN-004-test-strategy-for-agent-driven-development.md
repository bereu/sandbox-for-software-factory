---
id: GEN-004
title: Test Strategy for Agent-Driven Development
domain: general
rules: true
---

# Test Strategy for Agent-Driven Development

## Context

In this project, AI agents write most of the code and open far more pull requests than humans can review line by line. Review therefore can't be the main safeguard. The tests have to carry code quality, and the tests themselves must be checked by machines, because the same agent that writes the code also writes, edits, and sometimes deletes the tests.

Pain points without a test strategy:

1. **Tautological tests**: an agent writes the code, then a test that mirrors it. Every line runs, but nothing meaningful is asserted.
2. **Hidden gaps**: a new untested file still passes a repo-wide 90% coverage average.
3. **Weakened gates**: an agent turns a red build green by editing, skipping (`test.skip`), or focusing (`test.only`) tests, or by lowering `coverageThreshold`.
4. **Non-hermetic tests**: tests that hit the real Open-Meteo API, a real LLM, or the real Postgres database are slow, flaky, and cost money, so people learn to re-run them until green.
5. **Over-mocking**: mocking the module under test proves nothing about it.
6. **Silent LLM regressions**: a prompt or model change degrades agent behavior. Unit tests that mock the model cannot see this.

Alternatives considered:

- **Rely on code review**: does not scale to agent PR volume, and reviewers miss weak assertions.
- **Global coverage threshold only**: cheap, but it measures volume, not effectiveness. It is blind to tautological tests and to untested new files hidden by the average.
- **End-to-end tests against the real model and APIs for everything**: catches real behavior, but it is slow, costs money per run, and is nondeterministic, so it cannot block merges reliably.
- **Layered, hermetic tests with deterministic gates, plus separate, advisory LLM evals** (chosen): fast and reliable gates block merges, and real-model checks inform them without making them flaky.

For sandbox-for-software-factory, every PR is gated by machines, so the strategy must be deterministic, fast (under 3 minutes for the blocking lane), and resistant to the shortcuts an agent takes when a check is red. The detailed rollout plan is in `IMPLEMENTATION.md`. Related: [TypeScript Code Harness](./GEN-002-typescript-code-harness.md), [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md), [Lint Suppression Policy](./GEN-003-lint-suppression-policy.md), [Mastra Boundary Schemas](./BE-001-mastra-boundary-schemas.md).

## Decision

Tests MUST follow the five layers below. Layers L1–L4 MUST run on `bun test`, MUST be hermetic, and MUST block merges. L5 is the only layer that may call a real model. It runs as Langfuse experiments, as chosen in `OVERVIEW.md` D12 and §3.3.

| Layer               | Target                                           | How                                                                                                                                                                                                                                                                                                                                        |
| ------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **L1 Unit**         | `src/lib/**`: API clients, parsing, domain logic | Stub `fetch` with `spyOn(globalThis, "fetch")`. Assert both the parsed result and the failure paths (HTTP error, schema mismatch, not found).                                                                                                                                                                                              |
| **L2 Tool**         | `src/mastra/tools/*.ts`                          | Call `tool.execute?.(input)` directly. Assert the output, and assert that invalid input returns `{ error: true }` without making a network call.                                                                                                                                                                                           |
| **L3 Workflow**     | `src/mastra/workflows/*.ts`                      | Build a test-only `Mastra` fixture (ARCH-001) and call `getWorkflow(key).createRun()`, then `run.start({ inputData })`. Assert `result.status`, the result, and the prompts the model received.                                                                                                                                            |
| **L4 Agent wiring** | `src/mastra/agents/*.ts` (tool choice, prompt)   | Use a plain-object AI SDK v2 mock model typed as `ConstructorParameters<typeof Agent>[0]["model"]`.                                                                                                                                                                                                                                        |
| **L5 Eval**         | Agent behavior quality with a real model         | Golden cases live in a **Langfuse dataset** curated from traces. `bun run eval` runs Langfuse experiments against it (code in `evals/`), scored by code scorers and Langfuse LLM-as-judge evaluators. It fails when scores regress past a threshold. Runs on PRs that change prompts, agents, or models (`OVERVIEW.md` §5.3), and nightly. |

Gates and their status:

- **Enforced now**: `bun run validate` (GEN-002) runs every L1–L4 test in random order (`bun test --randomize`) with `coverageThreshold` of at least `lines = 0.9` and `functions = 0.9`. The `GEN-004-*.rules.ts` checks listed under Compliance also run on every validate. In addition, each MUST pass wherever `validate` runs (edit-time hook excepted):
  - **Diff coverage**: `bun run test:diff-coverage` (`scripts/diff-coverage.ts`) fails when less than 90% of the changed executable lines in `src/` ran, against the merge base with `origin/main`, uncommitted and untracked files included.
  - **Test integrity**: `bun run test:integrity` (`scripts/test-integrity.ts`) fails when a change deletes a test whose source still exists, drops `expect(` calls from a test while changing source, or lowers `coverageThreshold`, Stryker `thresholds.break`, or an `"error"` lint rule. Only a human waives the `expect(` check, with the `tests-reviewed` PR label (`validate:tests-reviewed`).
  - **Edit-time guard**: the Claude Code `PreToolUse` hook (`scripts/guard-test-edits.ts`) blocks an agent edit that removes an `expect(` or adds `.skip`/`.only`/`.todo`/`.fails` in a `*.test.ts` or `*.oracle.ts` file.
  - **Mutation testing**: StrykerJS with `@hughescr/stryker-bun-runner` (per-test coverage). `bun run test:mutate:changed` mutates the changed source files on every PR (CI `mutation` job); the nightly workflow runs the full `bun run test:mutate`. `stryker.config.json` `thresholds.break` (baseline 65, measured 68.5 on 2026-12-17) only ratchets up.
  - **Protected files**: `.github/CODEOWNERS` requires a human for test configuration, thresholds, ADRs, scripts, hooks, and CI.
- **Planned**:
  - The L5 eval lane (`bun run eval`, Langfuse dataset experiments). It may start advisory while its threshold is tuned, but it MUST be blocking before `OVERVIEW.md` Phase 5 counts as done ("a regressed prompt fails CI"). Its policy lives in [OBS-001](./OBS-001-langfuse-tracing-and-eval-policy.md).

Scope: test structure, isolation, and the test-related gates. Lint and typecheck configuration belong to [GEN-002](./GEN-002-typescript-code-harness.md). Where source and tests live belongs to [ARCH-001](./ARCH-001-mastra-application-layout-on-bun.md). Property-based oracle tests are a separate lane beside L1–L4, defined in [GEN-006](./GEN-006-oracle-testing-with-tanstack-oracles.md).

Key definitions:

- **Hermetic**: makes no real network call, no real LLM call, and reads or writes no persistent database file. Mastra fixtures use `new InMemoryStore()`.
- **Process boundary**: `fetch`, the language model, and storage. Only these may be mocked.

## Do's and Don'ts

### Do

- **DO** add a co-located `<name>.test.ts` for every file in `src/lib/`, `src/mastra/tools/`, and `src/mastra/workflows/`.
- **DO** stub HTTP with `spyOn(globalThis, "fetch").mockImplementation(...)` and call `mock.restore()` in `afterEach`.
- **DO** test failure paths as well as the success path: HTTP errors, schema mismatches, unknown input, and `result.status === "failed"`.
- **DO** run workflows through a hermetic `new Mastra({ agents, workflows, storage: new InMemoryStore(), logger: false })` fixture that uses the same registry keys as `src/mastra/index.ts`.
- **DO** assert what the model received (record `doStream` prompts in the mock) when a step builds a prompt from data.
- **DO** prove a new test can fail: break the code under test once (a manual mutation), watch the test go red, then revert.
- **DO** raise `coverageThreshold` in `bunfig.toml` when coverage rises.
- **DO** write `// @ts-expect-error -- <reason>` only to feed deliberately invalid input to a schema-validation test.

### Don't

- **DON'T** commit `test.only`, `test.skip`, `test.todo`, `describe.only`, `describe.skip`, `it.only`, or `it.skip`.
- **DON'T** give an `Agent` a string model ID (such as `"openai/..."`) inside a `*.test.ts`; that calls a real LLM.
- **DON'T** import `src/mastra/index.ts` from a test; it connects to the real Postgres database and opens the DuckDB file.
- **DON'T** mock the module under test or its pure helpers. Mock only `fetch`, the model, and storage.
- **DON'T** delete or weaken an existing assertion to make a change pass. Fix the code, or explain the behavior change in the PR.
- **DON'T** lower `coverageThreshold`, or exclude source files from coverage, to get a green gate.
- **DON'T** use snapshot tests for LLM output. Use L5 scorers on the Langfuse dataset instead.
- **DON'T** call a real model from `bun test`. Real-model checks belong in `bun run eval` (L5).
- **DON'T** add Jest or Vitest. Stryker uses its `command` runner with `bun test`. The only exception is the oracle lane in `oracles/`, which runs on Vitest per [GEN-006](./GEN-006-oracle-testing-with-tanstack-oracles.md).

## Implementation Pattern

### Good: hermetic workflow test (L3)

```ts
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { Agent } from "@mastra/core/agent";
import { Mastra } from "@mastra/core/mastra";
import { InMemoryStore } from "@mastra/core/storage";
import { weatherWorkflow } from "./weather-workflow";

type AgentModel = ConstructorParameters<typeof Agent>[0]["model"];

function mockModel(prompts: unknown[]): AgentModel {
  return {
    specificationVersion: "v2",
    provider: "test",
    modelId: "mock",
    supportedUrls: {},
    doGenerate: async () => ({
      content: [{ type: "text", text: "ok" }],
      finishReason: "stop",
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      warnings: [],
    }),
    doStream: async (options) => {
      prompts.push(options.prompt); // record what the model was asked
      return {
        stream: new ReadableStream({
          start(c) {
            c.enqueue({ type: "stream-start", warnings: [] });
            c.enqueue({ type: "text-start", id: "t" });
            c.enqueue({ type: "text-delta", id: "t", delta: "ok" });
            c.enqueue({ type: "text-end", id: "t" });
            c.enqueue({
              type: "finish",
              finishReason: "stop",
              usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
            });
            c.close();
          },
        }),
      };
    },
  };
}

afterEach(() => mock.restore());

test("plans activities from the forecast", async () => {
  // spyOn(globalThis, "fetch") ... stub Open-Meteo here
  const prompts: unknown[] = [];
  const weatherAgent = new Agent({
    id: "weather-agent",
    name: "Weather Agent",
    instructions: "test",
    model: mockModel(prompts),
  });
  const mastra = new Mastra({
    agents: { weatherAgent }, // same key as src/mastra/index.ts
    workflows: { weatherWorkflow },
    storage: new InMemoryStore(),
    logger: false,
  });

  const run = await mastra.getWorkflow("weatherWorkflow").createRun();
  const result = await run.start({ inputData: { city: "Berlin" } });

  expect(result.status).toBe("success");
  expect(JSON.stringify(prompts)).toContain("Slight rain");
});
```

The full version is `src/mastra/workflows/weather-workflow.test.ts`. A plain object is used because `createMockModel` and `MastraLanguageModelV2Mock` from `@mastra/core/test-utils/llm-mock` do not typecheck under `exactOptionalPropertyTypes`.

### Bad: non-hermetic and tautological

```ts
import { mastra } from "../index"; // BAD: connects to the real Postgres and opens mastra.duckdb

test.only("weather works", async () => {
  // BAD: test.only silently skips the rest of the suite
  const agent = new Agent({ id: "a", name: "a", instructions: "", model: "openai/gpt-4o" }); // BAD: real LLM
  const out = await weatherTool.execute?.({ location: "Berlin" }); // BAD: real network
  expect(out).toBeDefined(); // BAD: passes for any output, including an error object
});
```

## Consequences

### Positive

- **Trustworthy gate**: L1–L4 are deterministic, so a red build means a real defect, not flakiness.
- **Fast feedback**: the whole suite runs in under a second today, which keeps the agent's Stop hook loop cheap.
- **No API cost in CI**: real-model calls are limited to the L5 lane.
- **Fewer escape hatches**: focused and skipped tests, real models in tests, app-index imports, and coverage regressions are rejected mechanically.
- **Failure paths covered**: error branches are required, not optional.
- **Clear target for agents**: each source folder maps to one layer and one test pattern.

### Negative

- **Mock maintenance**: the plain-object AI SDK v2 mock must track Mastra's model types, and may break on a Mastra upgrade.
- **Fixture duplication**: test `Mastra` fixtures repeat registry keys from `src/mastra/index.ts`.
- **Coverage is not effectiveness**: mutation testing measures it, but only against the break threshold; a surviving mutant below the threshold still merges.
- **CI time**: the mutation job adds minutes per PR, and the PR merge needs `origin/main` history (`fetch-depth: 0`).
- **Eval cost and noise**: the L5 lane costs money per run and stays advisory until it is stable.

### Risks

- **Registry keys in test fixtures drift from `src/mastra/index.ts`, so a test passes while production fails to resolve the agent.** **Mitigation:** ARCH-001 manual review item now. Later, an Archgate rule that cross-checks `getAgent`/`getWorkflow` keys against `index.ts`.
- **Agents weaken assertions without deleting tests, which no current rule detects.** **Mitigation:** the edit-time guard, the test-integrity check, StrykerJS mutation testing, and CODEOWNERS on thresholds. An agent can still rewrite a test through the shell; CI's integrity check is the backstop.
- **The mock model diverges from real model streaming behavior.** **Mitigation:** the L5 eval lane exercises the real model nightly.

## Compliance and Enforcement

### Automated enforcement

- `GEN-004-test-strategy-for-agent-driven-development.rules.ts`:
  - `sibling-test-exists`: every non-test `.ts` file in `src/lib/`, `src/mastra/tools/`, and `src/mastra/workflows/` has a `<name>.test.ts` next to it.
  - `no-focused-or-skipped-tests`: no `test`, `it`, or `describe` combined with `.only`, `.skip`, or `.todo` in `*.test.ts`.
  - `no-real-model-in-tests`: no string `model:` value in `src/**/*.test.ts`.
  - `no-app-index-in-tests`: no relative import of the app `index` (the `Mastra` instance) from `src/**/*.test.ts`.
  - `coverage-floor`: `bunfig.toml` keeps `coverageThreshold` `lines` and `functions` at or above `0.9`.
  - `quality-gates-wired`: `validate` runs `test:diff-coverage` and `test:integrity`; `test` passes `--randomize`; CI runs `test:mutate:changed`; the nightly workflow runs `test:mutate`; the `PreToolUse` hook runs `scripts/guard-test-edits.ts`.
  - `mutation-break-floor`: `stryker.config.json` `thresholds.break` stays at or above 65.
- `bun run validate` (GEN-002) runs the test suite and the coverage threshold locally, in the Stop hook, in lefthook pre-push, and in CI.

### Manual enforcement

Reviewers MUST verify:

1. New tests assert specific values, not just `toBeDefined()` or `not.toThrow()`.
2. Every new error branch has a test.
3. Test `Mastra` fixture keys match `src/mastra/index.ts`.
4. The PR does not remove or loosen existing `expect(` assertions without explaining why in its description.

### Exceptions

A file that cannot be meaningfully tested (for example pure type exports) needs lead architect approval, documented in this ADR under an "Approved Exceptions" section along with the rule change that excludes it.

## References

- [TypeScript Code Harness](./GEN-002-typescript-code-harness.md)
- [Oracle Testing with TanStack Oracles](./GEN-006-oracle-testing-with-tanstack-oracles.md)
- [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md)
- [Lint Suppression Policy](./GEN-003-lint-suppression-policy.md)
- [Mastra Boundary Schemas](./BE-001-mastra-boundary-schemas.md)
- `IMPLEMENTATION.md`: rollout plan for diff coverage, mutation testing, the test-integrity check, and evals
- [Bun test runner](https://bun.com/docs/cli/test) · [bunfig `[test]` options](https://bun.com/docs/runtime/bunfig)
- `OVERVIEW.md` D12 and §3.3: Langfuse Cloud for tracing, datasets, and evals
- [Langfuse: experiments in CI/CD](https://langfuse.com/docs/evaluation/experiments/experiments-ci-cd)
- [StrykerJS configuration](https://stryker-mutator.io/docs/stryker-js/configuration)
- [diff-cover](https://github.com/Bachmann1234/diff_cover)

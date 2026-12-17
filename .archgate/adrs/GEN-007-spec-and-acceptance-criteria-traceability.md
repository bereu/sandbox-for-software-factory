---
id: GEN-007
title: Spec and Acceptance Criteria Traceability
domain: general
rules: true
---

# Spec and Acceptance Criteria Traceability

## Context

Agents write most of this repository's code, and an agent declares a task done when its own tests pass. Those tests prove what the agent thought of, not what was asked for, and they say nothing about why the behavior matters. The exec plans in `docs/exec-plans/` describe the work, but without a machine-checked link from each requirement to its proof, and from each requirement back to its purpose, scope and intent both drift.

Pain points without traceable specs:

1. **Silent scope loss**: a slice lists five behaviors, the agent implements and tests three, and every gate is green.
2. **Unfalsifiable "done"**: "Done when the Slack adapter works" cannot fail, so it is never checked.
3. **Lost intent**: a scenario survives but nobody remembers whose need it serves, so it is "simplified" away or kept forever.
4. **Implementation-shaped specs**: requirements written as code steps change with every refactor and stop describing behavior.

Alternatives considered:

- **A spec-driven framework (GitHub Spec Kit, AWS Kiro, Tessl, BMAD)**: structured requirements → design → tasks, but Thoughtworks rates the technique "Assess", generated specs cost more review time than they save, and each tool adds a second source of truth beside the ADRs and exec plans.
- **EARS sentences in exec-plan markdown** (this ADR's first version): falsifiable and grep-able, but no standard tooling, no editor support, and no place for intent.
- **Executable Cucumber.js**: runs `.feature` files through step definitions, but it is a third test runner beside `bun test` and the oracle lane, against [GEN-002](./GEN-002-typescript-code-harness.md) and [GEN-004](./GEN-004-test-strategy-for-agent-driven-development.md).
- **Gherkin `.feature` files as the spec, parsed but not executed, proven by `bun test`** (chosen): standard BDD format (Feature, Rule, Scenario, Given/When/Then) with editor support and an intent block, parsed by `@cucumber/gherkin` for checks, while each scenario's proof stays an ordinary `bun:test` test, oracle, or eval.

For sandbox-for-software-factory, the factory will run this loop on other repositories too, so "done" must be machine-verifiable and the reason for each behavior must survive the session that wrote it. Related: [GEN-004](./GEN-004-test-strategy-for-agent-driven-development.md), [GEN-006](./GEN-006-oracle-testing-with-tanstack-oracles.md), [OBS-001](./OBS-001-langfuse-tracing-and-eval-policy.md), [GEN-002](./GEN-002-typescript-code-harness.md).

## Decision

Behavior specs MUST be Gherkin `.feature` files under `specs/<area>/`. An exec plan holds the work (slices, decisions); its feature file holds the behavior. Every feature MUST:

- **Link its plan**: a `@plan:<name>` tag on `Feature:`, naming `docs/exec-plans/{active,completed}/<name>.md`.
- **State its intent**: the Feature description opens with three lines, in order: `In order to <value>`, `As a <role>`, `I want <capability>`. Free text after them explains the context.
- **Group by slice**: one `Rule:` per plan slice (`Rule: W1 - every scenario has a proof`).
- **Specify declaratively**: each `Scenario` has at least one `When` (the action) and one `Then` (the observable outcome), written in domain language: what the user or caller does and sees, not function names, file paths, or internal steps.
- **Carry one ID**: exactly one tag `@<CODE>-<SLICE>-<n>` per scenario (`@WQ-W1-1`), unique across `specs/`. `<CODE>` is the plan's 2–4 capital-letter code.
- **Name its proof**: a test, oracle law, eval case, or check under `src/`, `oracles/`, `evals/`, `scripts/`, or `.archgate/` whose code (not a comment) contains the ID: `test("WQ-W1-1: …")`.
- **Manual proof**: `@manual` only when no machine check can exist, with the reason as the scenario's description.

`bun run test:specs` (`scripts/spec-check.ts`) checks all of this in `bun run validate`. Exec plans no longer list acceptance criteria themselves. A plan moves to `docs/exec-plans/completed/` when every slice is ✅; its feature file stays in `specs/` as living documentation.

Scope: behavior specs and their proof links. How tests are written is [GEN-004](./GEN-004-test-strategy-for-agent-driven-development.md); oracles are [GEN-006](./GEN-006-oracle-testing-with-tanstack-oracles.md); evals are [OBS-001](./OBS-001-langfuse-tracing-and-eval-policy.md). Plans written before this ADR without specs are not checked until they get one.

## Do's and Don'ts

### Do

- **DO** start a plan from `docs/exec-plans/TEMPLATE.md` and its feature from the template inside it.
- **DO** write the intent first (`In order to` / `As a` / `I want`), then scenarios that each show one rule of it.
- **DO** write scenarios at the level a maintainer or user would describe them: "Given a change whose new line runs in no test / When changed-line coverage is below 90% / Then the gate fails and names the line".
- **DO** write the proving test first, red, named with the scenario ID: `test("WQ-W3-1: an untested changed line fails …", …)`.
- **DO** keep scenario IDs stable; retire a scenario by deleting it with a decision-log entry in its plan.
- **DO** run `bun run test:specs` after editing a `.feature` file.

### Don't

- **DON'T** execute `.feature` files with Cucumber.js, Vitest, or Jest plugins; `bun test` proves scenarios (GEN-002, GEN-004).
- **DON'T** write imperative steps ("When I call `parseDiff` with …", "Then `result.uncovered[0]` is …"); that is the test's job.
- **DON'T** put a scenario ID in a comment or an unrelated string to satisfy the check; the ID belongs in the check that proves it.
- **DON'T** use `@manual` for behavior a test, oracle, or eval can check.
- **DON'T** reuse a scenario ID, or list acceptance criteria in exec-plan markdown.
- **DON'T** put `.feature` files outside `specs/`.

## Consequences

### Positive

- **Falsifiable done:** every scenario names a check that can fail.
- **Intent survives:** each feature says whose need it serves and why, next to the scenarios that serve it.
- **Standard format:** Gherkin has editor support (syntax highlighting, outline, navigation) and is readable by non-engineers.
- **One runner:** scenarios are proven by `bun test`; no step-definition layer to maintain.
- **Agent-friendly:** a scenario ID is a grep target from spec to test and back.

### Negative

- **No step reuse:** without an executing runner, the Given/When/Then text and the test are written separately and can drift in wording.
- **Presence, not correctness:** the check proves a test names the scenario, not that it tests it; review and mutation testing cover that.
- **Two files per plan:** the plan (work) and the feature (behavior) must be kept in step.

### Risks

- **Scenario text and its test drift apart.** **Mitigation:** the `verifier` subagent reads each scenario and its proof and reports `WEAK` proofs; reviewers compare them.
- **Agents game the check with an ID in a comment.** **Mitigation:** comment-only lines never count; mutation testing (GEN-004) catches proofs that assert nothing.
- **Imperative steps creep in.** **Mitigation:** the manual review checklist below; the Don'ts give the exact anti-pattern.

## Compliance and Enforcement

### Automated enforcement

- `scripts/spec-check.ts` (`bun run test:specs`, inside `bun run validate`): plan link, intent lines, one unique ID per scenario, a `When` and a `Then` per scenario, a reason on `@manual`, and a proof for every other scenario. Parse errors fail.
- `GEN-007-spec-and-acceptance-criteria-traceability.rules.ts`:
  - `spec-check-wired`: `validate` runs `test:specs`, which runs `scripts/spec-check.ts`.
  - `features-in-specs-dir`: no `.feature` file outside `specs/`.
  - `no-criteria-in-plans`: no exec plan lists acceptance criteria as `- **<ID>** …` bullets.

### Manual enforcement

Reviewers MUST verify:

1. The intent names a real role and value, not "As a developer I want the code".
2. Each scenario is declarative: domain language, no function names or internal steps.
3. Each proof asserts the outcome its `Then` states.
4. `@manual` is used only where no machine check can exist.

### Exceptions

Plans written before this ADR without a feature file are exempt until they get one. Other exceptions require lead architect approval, documented in this ADR.

## References

- [Test Strategy for Agent-Driven Development](./GEN-004-test-strategy-for-agent-driven-development.md)
- [Oracle Testing with TanStack Oracles](./GEN-006-oracle-testing-with-tanstack-oracles.md)
- [Langfuse Tracing and Eval Policy](./OBS-001-langfuse-tracing-and-eval-policy.md)
- [TypeScript Code Harness](./GEN-002-typescript-code-harness.md)
- `docs/exec-plans/TEMPLATE.md`, `specs/dev-workflow/quality-gates.feature`, `docs/exec-plans/active/dev-workflow-and-quality.md`
- [Gherkin reference](https://cucumber.io/docs/gherkin/reference/) · [`@cucumber/gherkin`](https://github.com/cucumber/gherkin) · [Writing better Gherkin (declarative style)](https://cucumber.io/docs/bdd/better-gherkin/) · [Thoughtworks Radar: spec-driven development](https://www.thoughtworks.com/en-us/radar/techniques/spec-driven-development)

---
id: ARCH-001
title: Mastra Application Layout on Bun
domain: architecture
rules: true
files:
  - "src/**"
---

# Mastra Application Layout on Bun

## Context

This project builds AI agents, tools, and workflows. Without a fixed runtime and folder layout, every new primitive raises the same questions: which package manager installs it, where the file lives, how it becomes visible in Studio and the REST API, and where non-framework code (HTTP clients, parsing, domain logic) belongs.

Pain points without a standard:

1. **Invisible primitives**: an agent or workflow that is not registered on the `Mastra` instance silently never appears in Studio or `/api/agents`.
2. **Framework lock-in everywhere**: integration code written inside tool `execute` functions cannot be unit-tested without Mastra runtime context and gets duplicated between tools and workflow steps (the original scaffold duplicated the Open-Meteo client and weather-code map).
3. **Lockfile drift**: mixing `npm`, `pnpm`, and `bun` produces competing lockfiles and non-reproducible installs.

Alternatives considered:

- **LangChain.js / LangGraph.js**: broad integration catalog, but heavier abstractions and a separate graph runtime; no built-in Studio for local agent debugging.
- **Vercel AI SDK alone**: excellent model layer, but no workflow engine, memory, or storage abstraction — those would be hand-built.
- **Mastra on Node.js with npm/pnpm**: viable, but slower installs and a second toolchain alongside Bun's built-in test runner.
- **Mastra on Bun** (chosen): one tool for install, scripts, and tests; Mastra supplies agents, workflows, memory, storage, and Studio.

For sandbox-for-software-factory, agents generate and change most code, so a layout that is mechanically checkable matters more than flexibility. Related: [TypeScript Code Harness](./GEN-002-typescript-code-harness.md), [Mastra Boundary Schemas](./BE-001-mastra-boundary-schemas.md).

## Decision

The application MUST use Mastra as its AI framework and Bun as its package manager, script runner, and test runner.

Layout:

- `src/mastra/index.ts` holds the single `Mastra` instance. Every agent and workflow MUST be registered there.
- `src/mastra/agents/`, `src/mastra/tools/`, `src/mastra/workflows/`, `src/mastra/scorers/` hold Mastra primitives only — thin wiring of schemas, instructions, and calls into `src/lib/`.
- `src/lib/` holds framework-agnostic code (API clients, parsing, domain logic). It MUST NOT import `@mastra/*`, so it stays unit-testable without a Mastra runtime. Integrations get one folder each, as `OVERVIEW.md` §5.1 lays out: `linear/`, `slack/`, `github/`, `runs/`, `cloud-run/`, `langfuse/`, `config/`.
- Tests are co-located as `*.test.ts` next to the code they test.
- **Two entrypoints, one instance.** The image has two entrypoints ([ARCH-002](./ARCH-002-runtime-topology-service-and-job.md)): the server (`mastra start`, which loads `src/mastra/index.ts`) and the task runner `src/runner.ts` (`bun src/runner.ts`, the Cloud Run Job). `src/runner.ts` MUST import the `mastra` instance from `src/mastra/index.ts` and resolve its agents by registry key. It MUST NOT construct its own `Mastra`. Its credential boundary is [SEC-001](./SEC-001-runner-credential-policy.md).
- `evals/` (repository root, outside `src/`) holds the Langfuse dataset experiments run by `bun run eval` ([GEN-004](./GEN-004-test-strategy-for-agent-driven-development.md) L5, [OBS-001](./OBS-001-langfuse-tracing-and-eval-policy.md)). It may import from `src/`; `src/` MUST NOT import from `evals/`.

Scope: application source layout and toolchain. Lint, typecheck, and gate configuration are covered by [GEN-002](./GEN-002-typescript-code-harness.md).

## Do's and Don'ts

### Do

- **DO** run `bun install`, `bun add`, and `bun run <script>` for all dependency and script operations.
- **DO** register every agent and workflow in `src/mastra/index.ts` (`agents: { ... }`, `workflows: { ... }`).
- **DO** put HTTP clients, response parsing, and business logic in `src/lib/` and call them from tool/step `execute` functions.
- **DO** keep `execute` functions to a few lines that delegate to `src/lib/`.
- **DO** co-locate tests as `src/**/<name>.test.ts`.
- **DO**, in a `*.test.ts` that runs a workflow or agent resolving primitives by registry key (`mastra.getAgent(...)`, `mastra.getWorkflow(...)`), build a hermetic test-only fixture `new Mastra({ agents, workflows, storage: new InMemoryStore(), logger: false })` that registers primitives under the **same keys** as `src/mastra/index.ts`. Importing `src/mastra/index.ts` in tests connects to the real Postgres database and opens the DuckDB file ([DATA-001](./DATA-001-mastra-storage-on-postgres.md)). Example: `src/mastra/workflows/weather-workflow.test.ts`.
- **DO** give such fixtures a minimal plain-object AI SDK v2 model typed as `ConstructorParameters<typeof Agent>[0]["model"]`. The mocks in `@mastra/core/test-utils/llm-mock` (`createMockModel`, `MastraLanguageModelV2Mock`) do not typecheck under `exactOptionalPropertyTypes` ([GEN-002](./GEN-002-typescript-code-harness.md)).

### Don't

- **DON'T** use `npm`, `yarn`, or `pnpm`, or commit `package-lock.json`, `yarn.lock`, or `pnpm-lock.yaml`.
- **DON'T** import `@mastra/*` from `src/lib/`.
- **DON'T** create a second `Mastra` instance or register primitives anywhere other than `src/mastra/index.ts` in application code. The only exception is the hermetic test fixture described above, which MUST live in a `*.test.ts` file.
- **DON'T** duplicate integration code between a tool and a workflow step; extract it to `src/lib/`.
- **DON'T** add a third entrypoint beside the server and `src/runner.ts`, or give the runner its own `new Mastra(...)`.
- **DON'T** import from `evals/` in `src/`.

## Consequences

### Positive

- **Discoverability:** every primitive is reachable from one file, and Studio shows all of them.
- **Testability:** `src/lib/` is tested with plain `bun test` and mocked `fetch`, no LLM or Mastra runtime needed.
- **No duplication:** shared integration code has one implementation.
- **Fast toolchain:** Bun installs, runs scripts, and tests with a single binary.

### Negative

- **Bun compatibility gaps:** some Node-specific packages may misbehave under Bun.
- **Indirection:** a trivial tool now spans two files (`tools/` and `lib/`).
- **Mastra churn:** Mastra releases frequently and its APIs evolve.

### Risks

- **Mastra breaking changes break the build.** **Mitigation:** `bun.lock` pins versions; CI runs `bun run validate` and `mastra build` on every PR before upgrades merge.
- **Agents bypass `src/lib/` and inline logic in `execute`.** **Mitigation:** the `max-lines-per-function` and `complexity` lint caps from GEN-002 and code review.

## Compliance and Enforcement

### Automated enforcement

- `ARCH-001-mastra-application-layout-on-bun.rules.ts`:
  - `primitives-registered`: every `src/mastra/agents/*.ts` and `src/mastra/workflows/*.ts` file is imported by `src/mastra/index.ts`.
  - `lib-framework-agnostic`: no `@mastra/*` import in `src/lib/`.
  - `bun-lockfile-only`: no npm, yarn, or pnpm lockfile exists.
  - `single-mastra-instance`: `new Mastra(` appears in no `src/**/*.ts` file other than `src/mastra/index.ts` and `*.test.ts` fixtures (this covers `src/runner.ts`).
  - `src-does-not-import-evals`: no `src/**/*.ts` imports from `evals/`.

### Manual enforcement

Reviewers MUST verify that new integration logic lives in `src/lib/` with tests, and that tools/steps only wire schemas to it. For test-only `Mastra` fixtures, reviewers MUST verify that the file is a `*.test.ts` and that its registry keys match `src/mastra/index.ts`. No automated check covers key drift yet.

### Exceptions

Exceptions require lead architect approval, documented as a separate ADR.

## References

- [TypeScript Code Harness](./GEN-002-typescript-code-harness.md)
- [Mastra Boundary Schemas](./BE-001-mastra-boundary-schemas.md)
- [Runtime Topology: Service and Job](./ARCH-002-runtime-topology-service-and-job.md)
- [Runner Credential Policy](./SEC-001-runner-credential-policy.md)
- `OVERVIEW.md` §5.1 (repository layout), §6 (this amendment)
- [Mastra documentation](https://mastra.ai/docs)
- [Bun documentation](https://bun.com/docs)

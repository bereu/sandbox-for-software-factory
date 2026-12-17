---
id: OBS-001
title: Langfuse Tracing and Eval Policy
domain: observability
rules: true
files:
  - "src/**"
---

# Langfuse Tracing and Eval Policy

## Context

The factory's behavior is mostly model behavior: which tool `chatAgent` picks, how good a coding plan is, whether a PR gets merged. Application logs say that a request happened; they do not show the prompt, the tool calls, the token cost, or whether the answer was right. A chat turn (Cloud Run service) and its coding run (Cloud Run Job) are also separate processes, but one conversation for the user.

Pain points without a policy:

1. **Lost spans**: a Cloud Run Job exits, or a service instance gets SIGTERM, with spans still buffered, so the most interesting traces (long runs, failures) are the ones that go missing.
2. **Split conversations**: chat turns and the job run of the same task appear as unrelated traces.
3. **Unattributable regressions**: without `environment` and `release` on traces, a quality drop cannot be tied to a deploy.
4. **Secrets in traces**: tool arguments and model inputs can carry tokens and personal data.
5. **Prompts edited outside review**: a prompt changed in a hosted UI changes production behavior without a diff, a test, or an eval.

Alternatives considered:

- **Cloud Trace / Cloud Logging only**: already in GCP, but no LLM-level views, token costs, datasets, or evaluators.
- **Mastra scorers alone**: code scorers run, but there is no UI, dataset workflow, or human feedback loop.
- **Self-hosted Langfuse on GCP**: data stays in the project, but needs ClickHouse, Redis, Postgres, and GCS (fixed cost). It is the fallback if data residency requires it (`OVERVIEW.md` §7 Q2).
- **Langfuse Cloud via `@mastra/langfuse`, prompts in git** (chosen, `OVERVIEW.md` D12, D13).

For sandbox-for-software-factory, the eval loop is how prompt and model changes are gated (`OVERVIEW.md` Phase 5: "a regressed prompt fails CI"), so tracing is part of the quality gate, not just debugging. Related: [Test Strategy for Agent-Driven Development](./GEN-004-test-strategy-for-agent-driven-development.md) (L5 eval lane), [Mastra Storage on Postgres](./DATA-001-mastra-storage-on-postgres.md) (local-only DuckDB observability store), [Runtime Topology: Service and Job](./ARCH-002-runtime-topology-service-and-job.md), [Runner Credential Policy](./SEC-001-runner-credential-policy.md).

## Decision

**Tracing**

- `LangfuseExporter` from `@mastra/langfuse` MUST be registered on the `Observability` config of the single `mastra` instance, so both entrypoints export ([ARCH-001](./ARCH-001-mastra-application-layout-on-bun.md)). Deployed, Langfuse is the only trace store; the DuckDB store and `MastraStorageExporter` are local-only ([DATA-001](./DATA-001-mastra-storage-on-postgres.md)).
- The `SensitiveDataFilter` span output processor MUST stay on.
- Deployed traces MUST carry `environment` (`dev`/`stg`/`prod`) and `release` (the image's commit SHA). The deploy workflow (`OVERVIEW.md` §5.3) provides both as env vars; the exporter reads them.
- One Langfuse **session per platform thread**: chat turns and the job run of a task share the session id. User and tenant ids go in metadata.
- **Flushing**: `src/runner.ts` MUST `await mastra.observability.flush()` before exit, on success and failure. The server MUST flush in its SIGTERM handler within the 10 s grace.

**Evals**

- **Online**: LLM-as-judge evaluators are configured in Langfuse (Mastra does not push scores), filtered on `agentId`: answer correctness for chat, plan quality for tasks. The server writes user feedback scores (Slack reaction or button, Linear session feedback) and outcome scores from GitHub webhooks (PR merged, CI passed, review rounds) via `@langfuse/client`.
- **Offline**: a Langfuse dataset curated from real traces; `bun run eval` (code in `evals/`) runs experiments against it on PRs that change prompts, agents, or models, and nightly. It fails when scores regress past a threshold. It MUST be blocking before Phase 5 is done ([GEN-004](./GEN-004-test-strategy-for-agent-driven-development.md) L5).

**Prompts**

- Prompts MUST live in git, next to the agents that use them. Langfuse prompt management (`withLangfusePrompt`, fetching prompts at runtime) MUST NOT be used until non-engineers need to tune prompts, which requires amending this ADR. Traces record the prompt version through `release`.

Scope: what is traced, where, with which metadata, and how evals gate changes. Application logs and uptime alerting stay in Cloud Logging/Monitoring.

## Do's and Don'ts

### Do

- **DO** keep `new LangfuseExporter()` and `new SensitiveDataFilter()` in `src/mastra/index.ts`.
- **DO** call `await mastra.observability.flush()` in a `finally` path of `src/runner.ts`, and in the server's SIGTERM handler.
- **DO** set the Langfuse session id from the platform thread key on both the chat turn and the job run.
- **DO** put user and tenant ids in trace metadata, never in span names.
- **DO** add real failing cases from traces to the eval dataset when a regression is fixed.
- **DO** run `bun run eval` on PRs that change prompts, agents, or model ids.

### Don't

- **DON'T** remove or bypass `SensitiveDataFilter`.
- **DON'T** fetch prompts from Langfuse at runtime or use `withLangfusePrompt`.
- **DON'T** exit the runner without flushing.
- **DON'T** add `@opentelemetry/*` as direct dependencies; they come transitively through `@mastra/langfuse` (`CLAUDE.md`).
- **DON'T** call a real model from `bun test`; real-model checks belong in `bun run eval` ([GEN-004](./GEN-004-test-strategy-for-agent-driven-development.md)).

## Consequences

### Positive

- **One view per conversation**: chat and task traces of a thread appear together.
- **Deploy attribution**: quality changes are tied to a `release`.
- **Gated prompt changes**: prompts go through review, tests, and evals like code.
- **No infrastructure**: Langfuse Cloud needs nothing to run.
- **Feedback loop**: user feedback, outcomes, and judge scores sit next to the traces they score.

### Negative

- **Data leaves GCP**: traces go to Langfuse Cloud, which may conflict with data residency (§7 Q2).
- **Usage cost**: Langfuse bills by volume; long coding runs produce large traces.
- **Eval flakiness**: real-model evals are non-deterministic and need tuned thresholds.

### Risks

- **Spans lost when the server instance is reclaimed.** **Mitigation:** flush in the SIGTERM handler; Cloud Logging keeps the application log as a fallback.
- **The redaction filter misses a new secret format.** **Mitigation:** the runner holds few secrets ([SEC-001](./SEC-001-runner-credential-policy.md)); review new tool arguments; add patterns to the filter when found.
- **Eval threshold too loose or too tight.** **Mitigation:** start advisory during Phase 5, tune on the curated dataset, then make blocking (GEN-004).

## Compliance and Enforcement

### Automated enforcement

- `OBS-001-langfuse-tracing-and-eval-policy.rules.ts`:
  - `langfuse-exporter-and-filter`: `src/mastra/index.ts` uses `LangfuseExporter` and `SensitiveDataFilter`.
  - `no-langfuse-prompt-management`: no `src/**/*.ts` uses `withLangfusePrompt` or fetches prompts from a Langfuse client.
  - `runner-flushes-observability`: once `src/runner.ts` exists, it calls `observability.flush(`.

### Manual enforcement

Reviewers MUST verify that deployed environments set the environment and release variables, that session ids derive from the thread key, and that PRs changing prompts, agents, or models ran `bun run eval`.

### Exceptions

Exceptions require lead architect approval, documented as a separate ADR.

## References

- [Test Strategy for Agent-Driven Development](./GEN-004-test-strategy-for-agent-driven-development.md)
- [Mastra Storage on Postgres](./DATA-001-mastra-storage-on-postgres.md)
- [Runtime Topology: Service and Job](./ARCH-002-runtime-topology-service-and-job.md)
- [Runner Credential Policy](./SEC-001-runner-credential-policy.md)
- [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md)
- `OVERVIEW.md`: D12, D13, §3.3, §6 Phase 5
- [Mastra Langfuse exporter](https://mastra.ai/docs/observability/tracing/exporters/langfuse) · [Langfuse experiments in CI/CD](https://langfuse.com/docs/evaluation/experiments/experiments-ci-cd)

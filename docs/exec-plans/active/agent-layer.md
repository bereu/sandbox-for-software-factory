# PLAN: Agent Layer and Code Architecture

Status: in progress. Slice A1 is done (2026-12-17). Design source: [OVERVIEW.md](../../../OVERVIEW.md) §3. Binding rules: the ADRs cited per row. Repository layout rules follow [repo-structure-and-data.md](./repo-structure-and-data.md) §3.

## 1. Code layers

```
 entrypoints        mastra start (server)            bun src/runner.ts (Job, Phase 4)
                         │                                   │
 instance           src/mastra/index.ts — the one Mastra instance (ARCH-001)
                    storage · observability · agents · workflows · channels config
                         │
 agents             src/mastra/agents/       chatAgent (chat path)   codingAgent (task path)
                         │ tools, memory, model
 tools / workflows  src/mastra/tools/<domain>/*.ts   src/mastra/workflows/*.ts
                         │ thin execute → one call into lib
 lib (no @mastra)   src/lib/<domain>/index.ts   linear/ slack/ github/ runs/ cloud-run/ config/ errors.ts
                         │
 external           Slack · Linear · GitHub · Vertex AI / model router · Cloud Run Jobs API · Langfuse
```

Dependency rules (each one is already enforced):

| Rule                                                           | Enforced by                                                |
| -------------------------------------------------------------- | ---------------------------------------------------------- |
| Arrows point down only; `src/lib/` never imports `@mastra/*`   | ARCH-001 `lib-framework-agnostic`                          |
| One `Mastra` instance; every agent and workflow registered     | ARCH-001 `single-mastra-instance`, `primitives-registered` |
| Platform SDKs only in `src/lib/<platform>/`                    | ARCH-003 `platform-sdks-in-lib-only`                       |
| Write tools need approval                                      | ARCH-003 `write-tools-require-approval`                    |
| Tool/step schemas on both sides                                | BE-001 `archgate/require-io-schemas`                       |
| `src/lib/` throws `AppError` and fetches through `fetchOk`     | BE-002                                                     |
| Runner holds no DB, platform, or vendor secrets                | SEC-001                                                    |
| Env vars read only in `src/mastra/index.ts`, `src/lib/config/` | GEN-005 `node/no-process-env`                              |

## 2. Agents

| Agent         | Runs in               | Model           | Memory                                   | Tools                                                                                                  | Phase |
| ------------- | --------------------- | --------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----- |
| `chatAgent`   | server (ARCH-002)     | fast chat model | Postgres, one thread per platform thread | `linear-*`, `slack-*`, `github-*` reads; writes with `requireApproval` (ARCH-003); `start-coding-task` | 1–4   |
| `codingAgent` | runner Job (ARCH-002) | stronger model  | `InMemoryStore` in the Job (SEC-001)     | `LocalSandbox` workspace commands; git via per-run token; events/inbox/result client                   | 4     |

Agent file conventions (A1 sets them):

- One file per agent: `src/mastra/agents/<name>-agent.ts`, registry key `<name>Agent`.
- Inject the model: `build<Name>Agent(model)` plus the exported instance built with the production model id. Tests build the real agent against a mock model, so instructions, memory, and tools are tested as shipped (GEN-004 L4).
- Instructions are a constant in the agent file (OBS-001: prompts in git). They describe only capabilities the agent has today.
- Memory is `new Memory()`, inheriting the instance storage (DATA-001); callers pass `{ resource, thread }`.

## 3. Slices

| Slice | Scope                                                                                                                                       | Done when                                                                       |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| A1 ✅ | `chatAgent`: instructions, memory, registered; L4 test (instructions sent, same-thread recall, thread isolation)                            | `bun run validate` green; Studio lists `chatAgent`                              |
| A2    | Slack channel adapter on `chatAgent` (`@chat-adapter/slack`); Langfuse session id = thread key (OBS-001)                                    | `@factory` in Slack (tunnel) answers in the thread; trace in Langfuse (Phase 1) |
| A3    | `src/lib/{linear,slack,github}/` + tools in `src/mastra/tools/<domain>/`; Linear adapter; approval cards                                    | OVERVIEW Phase 2 demos                                                          |
| A4    | `src/lib/runs/`, `src/lib/cloud-run/`, `start-coding-task` tool, `codingAgent`, `src/runner.ts`                                             | OVERVIEW Phase 4 demo; SEC-001 runtime test                                     |
| A5    | Retire the weather example: delete agent, tool, workflow, `src/lib/open-meteo.ts`; repoint ADR examples (ARCH-001, BE-001, BE-002, GEN-004) | No ADR cites a weather file; coverage floor holds                               |

## 4. Architecture check (2026-12-17)

| #   | Finding                                                                                                  | Action                                          |
| --- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| C1  | Only scaffold primitives existed (weather); no chat-path agent.                                          | Fixed by A1.                                    |
| C2  | Weather files are the canonical examples in four ADRs, so deleting them now would break ADR references.  | A5, after A2 gives a real replacement.          |
| C3  | `src/lib/` is flat (`errors.ts`, `open-meteo.ts`); the `<domain>/index.ts` convention is not an ADR yet. | repo-structure Phase 4, with A3's first domain. |
| C4  | Env is read inline in `src/mastra/index.ts`; no Zod config in `src/lib/config/` (OVERVIEW §5.4).         | Add with A2, which brings Slack secrets.        |
| C5  | Runtime DB files under `src/mastra/public/` ship in the build (repo-structure S2).                       | repo-structure Phase 1.                         |
| C6  | Model is `openai/*` with `OPENAI_API_KEY`; OVERVIEW D10 says Vertex AI and §7 Q1 is open. No ADR.        | Decide Q1, then a model ADR before Phase 3.     |
| C7  | The AI SDK v2 mock model is copied in two test files.                                                    | Extract when a third test needs it.             |
| C8  | OBS-001 wants `bun run eval` on prompt/agent changes, but the eval lane (`evals/`) does not exist yet.   | Deferred to OVERVIEW Phase 5; A1 has no eval.   |

## 5. Open questions

1. Chat model (OVERVIEW §7 Q1): which fast model for `chatAgent`, and Vertex AI from Phase 3?
2. A5 timing: retire the weather example right after A2, or keep it as a reference until A3?

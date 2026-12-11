# Design: Error Handling

Status: accepted (2026-12-11). Binding parts: ADR [BE-002](../../.archgate/adrs/BE-002-error-handling.md).
Inputs: `OVERVIEW.md` rev 2, ADRs BE-001, ARCH-001, GEN-002, GEN-004, GEN-005, DATA-001, `package.json`, `@mastra/core@1.89.0` (installed), Mastra docs (Context7, `/mastra-ai/mastra`).

## 1. What we have today

| Area                                 | Current state                                                                                                                                                                | Gap                                                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `src/lib/open-meteo.ts`              | Throws plain `Error` with the HTTP status (BE-001); `ZodError` on bad payloads; `Error` for "not found"                                                                      | No way for callers to tell a retryable failure (503) from a permanent one (404, bad input)            |
| Tools                                | `execute` throws; Mastra wraps the throw in `MastraError TOOL_EXECUTION_FAILED` and feeds a `tool-error` back to the model; invalid input returns `{ error: true, message }` | Tool error messages are not reviewed for "safe and actionable for the model"                          |
| Workflows                            | No `retries`, no `onError`                                                                                                                                                   | A transient Open-Meteo 503 fails the run; no one is told                                              |
| `weather-workflow` `plan-activities` | `await response.text`                                                                                                                                                        | Verified: it rejects when the model stream errors (`@mastra/core@1.89.0`); an L3 test now guards this |
| Agent                                | Single string model, Mastra default error processors                                                                                                                         | No model fallback                                                                                     |
| Server                               | Mastra default error responses                                                                                                                                               | No `server.onError`; no error reference shown to users                                                |
| Lint                                 | GEN-005 P3: `no-empty`, `only-throw-error`, `prefer-promise-reject-errors`, `ai-guard/no-catch-without-use`                                                                  | Already blocks swallowed errors; keep                                                                 |

Libraries in use: `@mastra/core`, `@mastra/pg`, `@mastra/memory`, `@mastra/observability` + `@mastra/langfuse`, `@mastra/loggers` (Pino), `zod@4`. Planned (OVERVIEW): `@chat-adapter/*`, `@linear/sdk`, `@slack/web-api`, `@octokit/app`, `@google-cloud/run`, `@langfuse/client`.

## 2. What Mastra already gives us (verified)

| Mechanism                                                                                                                                                                                                                          | Where                    | Use it for                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------- |
| `MastraError` with `ErrorDomain` (`TOOL`, `AGENT`, `LLM`, `MASTRA_WORKFLOW`, `STORAGE`, …) and `ErrorCategory` (`USER`, `SYSTEM`, `THIRD_PARTY`, `UNKNOWN`)                                                                        | `@mastra/core/error`     | Reading Mastra's own failures; we do not need to throw it ourselves                       |
| `MastraNonRetryableError`                                                                                                                                                                                                          | `@mastra/core/error`     | Thrown from a step to skip remaining `retries`                                            |
| `classifyProviderError(err)` → `auth`, `quota`, `rate_limited`, `context_overflow`, `model_rejected`, `tool_history_rejected`, `timeout`, `unavailable`, `invalid_request`, `unknown`; plus `providerRequestId`, `providerModelId` | `@mastra/core/error`     | Mapping LLM failures to user messages and metrics without parsing vendor errors ourselves |
| Model fallback list `model: [{ model, maxRetries }, …]`                                                                                                                                                                            | Agent config             | Fails over on 5xx, rate limit, timeout                                                    |
| `StreamErrorRetryProcessor` (default, `maxRetries: 2`, no retry on unknown errors or HTTP 400)                                                                                                                                     | Agent `errorProcessors`  | Transient stream failures; keep the default                                               |
| Step `retries`, workflow `retryConfig: { attempts, delay }`                                                                                                                                                                        | Workflows                | Transient failures in idempotent steps                                                    |
| Workflow `onError` / `onFinish` (errors inside them are logged, not propagated)                                                                                                                                                    | `createWorkflow` options | Notifying the platform thread                                                             |
| `stream.error`, `getFullOutput()`, `onError`, `onAbort`, `abortSignal`                                                                                                                                                             | `agent.stream()`         | Detecting stream failures and cancelling (Linear stop signal)                             |
| `server.onError(err, c)`                                                                                                                                                                                                           | `new Mastra({ server })` | One place for HTTP error shape and logging                                                |
| `requireApproval`: invalid input is returned to the model before approval is requested                                                                                                                                             | `createTool`             | Write tools                                                                               |

## 3. Principles

1. **Classify once, at the source.** The code that sees the raw failure (HTTP status, provider error) decides `kind` and `retryable`. Callers never parse messages.
2. **Retry in exactly one layer per call path.** Stacked retries multiply (model retries × processor retries × step retries × Job retries). §6 fixes the budget.
3. **Never retry a non-idempotent write blindly.** Creating a Linear issue, posting a Slack message, opening a PR: check-then-act or use an idempotency key.
4. **Fail loudly, tell the user.** No swallowed errors (GEN-005 P3 already enforces). Every failure after an ack ends as a message in the originating thread.
5. **Two audiences, two messages.** The user/model gets a short, safe, actionable message plus a reference id. Logs and Langfuse get the cause chain, status, request ids.
6. **Throw, don't return `Result`.** Mastra tools, steps, and agents are throw-based; a `Result` type would add a dependency and need unwrapping at every Mastra boundary.

## 4. Error taxonomy

One `kind` vocabulary across HTTP clients and LLM calls. LLM kinds reuse `classifyProviderError` names.

| `kind`                                          | Typical source                                  | Retryable                | User-facing outcome                             |
| ----------------------------------------------- | ----------------------------------------------- | ------------------------ | ----------------------------------------------- |
| `invalid_input`                                 | Tool/step input, user request                   | No                       | Model or user corrects the input                |
| `not_found`                                     | HTTP 404, empty search                          | No                       | Model asks the user (e.g., "which city?")       |
| `auth`                                          | HTTP 401, expired token, provider `auth`        | No                       | "Integration is not connected" + alert ops      |
| `forbidden`                                     | HTTP 403                                        | No                       | "I don't have access to X"                      |
| `conflict`                                      | HTTP 409, duplicate create                      | No                       | Report the existing object                      |
| `rate_limited`                                  | HTTP 429, provider `rate_limited`               | Yes, honor `Retry-After` | Delay, then "busy, try again"                   |
| `unavailable`                                   | HTTP 5xx, network error, provider `unavailable` | Yes                      | Fallback model / retry, then apology            |
| `timeout`                                       | Abort/deadline, provider `timeout`              | Yes (once)               | Same as `unavailable`                           |
| `bad_response`                                  | `ZodError` on external data                     | No                       | Apology; this is a contract break, alert        |
| `quota` / `context_overflow` / `model_rejected` | Provider                                        | No                       | Ops alert / trim history / safe refusal message |
| `internal`                                      | Bug, invariant broken                           | No                       | Apology + reference id; alert                   |

## 5. Design by layer

### 5.1 `src/lib/` (framework-agnostic, ARCH-001)

Add `src/lib/errors.ts` (no `@mastra/*` import):

```ts
export type ErrorKind =
  | "invalid_input"
  | "not_found"
  | "auth"
  | "forbidden"
  | "conflict"
  | "rate_limited"
  | "unavailable"
  | "timeout"
  | "bad_response"
  | "internal";

export class AppError extends Error {
  constructor(
    readonly kind: ErrorKind,
    message: string,
    readonly details: {
      service?: string;
      status?: number;
      retryAfterMs?: number;
      cause?: unknown;
    } = {},
  ) {
    super(message, { cause: details.cause });
    this.name = "AppError";
  }
  get retryable(): boolean {
    return this.kind === "rate_limited" || this.kind === "unavailable" || this.kind === "timeout";
  }
}

/** Maps a non-ok Response to an AppError. Keeps BE-001's "error names the status". */
export function httpError(service: string, response: Response): AppError {
  /* 400→invalid_input, 401→auth,
  403→forbidden, 404→not_found, 409→conflict, 408→timeout, 429→rate_limited (parse Retry-After),
  5xx→unavailable, else internal */
}
```

Rules:

- `fetchJson`-style helpers throw `httpError(...)` instead of `new Error(...)`. The message still names the HTTP status (BE-001).
- Domain "not found" throws `new AppError("not_found", "Location 'X' not found")`.
- `ZodError` from `schema.parse` propagates unchanged (BE-001: don't catch and swallow). Classifiers treat `ZodError` as `bad_response`.
- Every `fetch` gets `signal: AbortSignal.timeout(ms)` so a hung upstream becomes `timeout`, not a stuck chat turn.
- Messages never contain tokens, signed URLs, or request bodies. They may contain ids the user gave us.
- SDK clients (Linear, Slack, Octokit) get a small `toAppError(err)` per client in `src/lib/<platform>/`. Check each SDK's own retry defaults when adding it (Phase 2), and turn its internal retries down to fit §6. Slack's `WebClient` and Octokit retry plugins have their own retry policies; verify against current docs before configuring.

### 5.2 Tools (`src/mastra/tools/`)

- `execute` stays thin and lets `AppError` propagate. Mastra turns it into a `tool-error` the model sees, so the model can recover (ask for a city, pick another issue).
- Read tools: no tool-level retry. The model loop is the retry.
- Write tools (`linear_create_issue`, `slack_post`, `github_open_pr`): `requireApproval`, no automatic retry, and an idempotency guard (search by a dedupe marker or store the created id in `runs`) before re-creating after a timeout.
- Tool descriptions tell the model what to do on common errors ("If the location is not found, ask the user to clarify").

### 5.3 Workflow steps (`src/mastra/workflows/`)

- Set `retries` (or workflow `retryConfig`) only on steps that are idempotent and call a remote service. Start with `retries: 2`, `delay: 1000`.
- A step helper in `src/mastra/` (it may import Mastra) converts permanent failures so retries are skipped:

```ts
// src/mastra/errors.ts
export function nonRetryable(err: unknown): never {
  if (err instanceof ZodError || (err instanceof AppError && !err.retryable)) {
    throw new MastraNonRetryableError(err.message, { cause: err });
  }
  throw err;
}
// execute: async ({ inputData }) => getForecast(inputData.city).catch(nonRetryable)
```

- Steps that stream an agent rely on `await stream.text` rejecting on a stream error (verified on `@mastra/core@1.89.0`); each such step has an L3 test with an erroring mock stream to catch a behavior change on upgrade.
- Every workflow that serves a platform thread sets `onError` to post the user message (§7) to that thread.

### 5.4 Agents and LLM calls

- **Model fallback** (D10, open question 1): `model: [{ model: <primary Vertex model>, maxRetries: 2 }, { model: <secondary Vertex model>, maxRetries: 1 }]`. Fallback covers 5xx, rate limit, timeout; it does not mask `auth`, `quota`, or `invalid_request`.
- Keep the default `errorProcessors` (`StreamErrorRetryProcessor` `maxRetries: 2`, history repair). Do not add a second retry wrapper around `agent.stream`.
- Map `classifyProviderError(err)` to the user message (§7) and to a metric label. Attach `providerRequestId` / `providerModelId` to logs.
- `context_overflow`: trim or summarize memory and retry once; do not fall back to another model.
- Pass `abortSignal` from the Linear stop signal / runner inbox; handle `onAbort` as a normal outcome, not an error.
- Structured output uses `errorStrategy: "strict"` where the result drives an action, `"fallback"` only for display text.
- Guardrail/tripwire outcomes (`status: "tripwire"`) are reported as a refusal, not as a failure.

### 5.5 Server and channels (Cloud Run service)

- `server.onError` in `src/mastra/index.ts`: log with the Mastra logger (cause chain, route, trace id) and return `{ error: { code, message, referenceId } }`. 4xx returns the safe message; 5xx returns a generic message. No stack traces or upstream messages in responses.
- Webhooks: signature failures are rejected by the adapters (no detail). After the ack, every failure is delivered in the thread: Slack thread reply, Linear `error` activity.
- `/internal/runs/:id/*`: reject inactive `RUN_ID` with 404/409 (`conflict`), so a retried runner call is safe. Event posts carry a sequence number; the server dedupes.
- Config validation (`src/lib/config/`, Zod) fails fast at boot: the process exits non-zero and Cloud Run keeps the previous revision.
- SIGTERM: stop accepting work, `await mastra.observability.flush()` within the 10 s grace period.

### 5.6 Runner (Cloud Run Job)

- **Exit code is the retry signal.** Cloud Run retries a non-zero exit (`max-retries=1`).
  - Exit non-zero only for infrastructure failures (clone failed with `unavailable`, server unreachable).
  - For deterministic failures (tests still fail after the agent's attempts, `auth`, `forbidden`), post `/result` with `status: "failed"` and a reason, then exit 0. Retrying these only creates a duplicate branch or PR.
- `try/finally`: always post a final event and `await mastra.observability.flush()`.
- SIGTERM or task timeout: push a WIP branch, post the state, exit; the resume path (OVERVIEW §3.1 step 8) continues from it.
- Runner → server calls retry with backoff (`unavailable`, `rate_limited`) because they are idempotent by design (above).

## 6. Retry budget

| Call path                   | Retrying layer                                                     | Budget                                     | Not retried by       |
| --------------------------- | ------------------------------------------------------------------ | ------------------------------------------ | -------------------- |
| Chat turn → LLM             | Model fallback (`maxRetries` per entry) + default stream processor | ≤ 2 + 1 attempts, ~30 s total              | Tool, step, server   |
| Tool → read API             | The model loop (tool-error → model decides)                        | Model's step limit                         | Tool code            |
| Tool → write API            | None                                                               | 0; idempotency guard                       | Everything           |
| Workflow step → remote read | Step `retries: 2`                                                  | 3 attempts                                 | Code inside the step |
| Runner → `/internal`        | Runner HTTP helper                                                 | 5 attempts, exponential + jitter, max 30 s | —                    |
| Job execution               | Cloud Run `max-retries=1`                                          | Infra failures only (exit code)            | —                    |

## 7. User-facing messages

One function in `src/lib/` maps `kind` (and provider kind) to a short message. Every message ends with a reference id: the Langfuse trace id, so support can open the trace.

| Kind                                     | Message (example)                                                       |
| ---------------------------------------- | ----------------------------------------------------------------------- |
| `rate_limited`, `unavailable`, `timeout` | "The model or service is busy. Please try again in a minute. (ref: …)"  |
| `auth`, `quota`                          | "The integration needs attention; the team has been notified. (ref: …)" |
| `forbidden`                              | "I don't have access to that resource."                                 |
| `not_found`, `invalid_input`             | Handled by the model in conversation; no canned text                    |
| `internal`, `bad_response`               | "Something went wrong on our side. (ref: …)"                            |

## 8. Observability and tests

- Logging: Pino via `mastra.getLogger()`; one error log per failure, at the layer that handles it (no log-and-rethrow at every level). Mastra already calls `trackException` for tool and step failures.
- Tracing: Mastra marks failed spans; `SensitiveDataFilter` stays on. Error kind goes in span metadata so Langfuse can filter.
- Alerts (Cloud Monitoring, Phase 6): rate of `auth`/`quota`/`bad_response`/`internal`; Job failure rate.
- Tests (GEN-004):
  - L1: `httpError` maps each status class; `Retry-After` parsing; `getForecast` throws `AppError` `not_found` / `unavailable` and `ZodError` (stubbed `fetch`).
  - L2: a tool surfaces `AppError` message; invalid input returns `{ error: true }` without a fetch.
  - L3: step retries on `unavailable` and stops at once on `not_found` (count `fetch` calls); a mock model whose `doStream` errors makes the workflow `failed` (this also settles the `plan-activities` question in §1); `onError` fires.
  - L4: mock model receives the `tool-error` content and asks the user.
  - Prove each new test can fail with one manual mutation.

## 9. Governance

Promote to **BE-002 Error Handling** (via the `archgate:quality-manager` / `adr-author` flow) with checkable rules:

- `src/lib/**` throws `AppError` (or lets `ZodError` propagate), never `new Error(` (rule: grep in `src/lib`, tests exempt).
- Every `fetch(` in `src/lib/**` passes a `signal` (rule: AST check in `.archgate/lint/oxlint.js`).
- Workflows that serve a thread declare `onError`.
- `MastraNonRetryableError` is thrown only via `src/mastra/errors.ts`.

BE-001's "throw an error that names the status" stays true; BE-002 only narrows the error type.

## 10. Rejected alternatives

| Option                                | Why not                                                                                                 |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `neverthrow` / `Result` types         | New dependency; every Mastra boundary is throw-based, so we would unwrap everywhere                     |
| `p-retry` or a generic retry wrapper  | Mastra already retries models, streams, and steps; a second layer multiplies attempts (§6)              |
| Sentry                                | Langfuse (LLM traces) + Cloud Logging/Monitoring already cover it; add only if those prove insufficient |
| Throwing `MastraError` from `src/lib` | Breaks ARCH-001 (`src/lib` must not import `@mastra/*`)                                                 |

## 11. Open questions

1. Primary and fallback models (OVERVIEW open question 1) decide the fallback list in §5.4.
2. Retry limits for runner write actions (push, PR) after a timeout: rely on the idempotency guard alone, or ask the user?
3. Should users see the reference id in Slack, or only in Linear's `error` activity?

## Sources

- Mastra: [Workflow error handling](https://mastra.ai/docs/workflows/error-handling) · [Models: fallbacks](https://mastra.ai/models) · [StreamErrorRetryProcessor](https://mastra.ai/reference/processors/stream-error-retry-processor) · [Server `onError`](https://mastra.ai/reference/configuration) · [Agent `stream()`](https://mastra.ai/reference/streaming/agents/stream)
- Installed source: `node_modules/@mastra/core/dist/error/` (`classifyProviderError`, `MastraNonRetryableError`), `workflows/types.d.ts` (`onError`, `onFinish`)

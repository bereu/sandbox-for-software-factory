---
id: BE-002
title: Error Handling
domain: backend
rules: true
files:
  - "src/**"
---

# Error Handling

## Context

The factory has two failure-prone paths (`OVERVIEW.md` §3.1): a chat path that must answer in seconds, and a task path that runs a coding agent for minutes to hours in a Cloud Run Job. Both call external services (Open-Meteo today; Linear, Slack, GitHub, Vertex AI next) and a language model, and both can fail transiently (HTTP 429/5xx, timeouts) or permanently (404, 401, schema mismatch).

Pain points without a shared error policy:

1. **Unclassified errors**: `src/lib/` throws plain `Error`, so a workflow cannot tell a 503 worth retrying from a 404 that will never succeed. It either retries everything (slow, wasteful) or nothing (fragile).
2. **Retry amplification**: Mastra already retries models (`maxRetries` per fallback entry), streams (`StreamErrorRetryProcessor`), and steps (`retries`); Cloud Run retries failed Jobs. Adding retries in more layers multiplies attempts and blows the Linear 10 s first-activity deadline.
3. **Hung calls**: a `fetch` with no timeout blocks a chat turn until the platform gives up.
4. **Duplicate side effects**: blindly retrying a write (create issue, post message, open PR) after a timeout creates duplicates.

Alternatives considered:

- **Plain `Error` everywhere** (status quo): no classification; every caller parses messages.
- **`Result` types (`neverthrow`)**: explicit, but a new dependency, and every Mastra tool, step, and agent is throw-based, so results are unwrapped at every boundary.
- **Throwing `MastraError` / `MastraNonRetryableError` from `src/lib/`**: classified, but violates ARCH-001 (`src/lib/` must not import `@mastra/*`).
- **A framework-agnostic `AppError` in `src/lib/`, mapped to Mastra at the step boundary** (chosen): one classification vocabulary, no new dependency, ARCH-001 intact.

For sandbox-for-software-factory, the code that sees a raw failure MUST classify it once, and exactly one layer per call path MUST own retries. The full design, including the retry budget and user-facing messages, is in `docs/design/error-handling.md`. Related: [Mastra Boundary Schemas](./BE-001-mastra-boundary-schemas.md), [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md), [Lint Rules Against Vibe-Coding Failure Modes](./GEN-005-lint-rules-against-vibe-coding-failure-modes.md).

## Decision

- `src/lib/` MUST signal failures with `AppError` from `src/lib/errors.ts`, which carries a `kind` (`invalid_input`, `not_found`, `auth`, `forbidden`, `conflict`, `rate_limited`, `unavailable`, `timeout`, `bad_response`, `internal`) and a derived `retryable` flag (`rate_limited`, `unavailable`, `timeout`). `ZodError` from `schema.parse` propagates unchanged (BE-001) and is treated as non-retryable.
- HTTP calls in `src/lib/` MUST go through `fetchOk(service, url)` in `src/lib/errors.ts`, which applies a timeout, maps network failures to `unavailable`/`timeout`, and maps a non-ok response to an `AppError` whose message names the HTTP status (BE-001).
- Workflow steps MUST convert permanent failures with `nonRetryable` from `src/mastra/errors.ts`, which rethrows non-retryable `AppError` and `ZodError` as `MastraNonRetryableError`. Only that file may construct `MastraNonRetryableError`.
- Retries MUST live in one layer per call path: model fallback and Mastra's default error processors for LLM calls; step `retries` for idempotent remote reads; none for write tools. Steps that call an agent MUST NOT set `retries`.
- A step that streams an agent MUST have an L3 test where the mock model's stream errors and the run ends `failed`. (`await stream.text` rejects on a stream error in `@mastra/core@1.89.0`; the test guards that behavior across upgrades.)
- Errors MUST NOT be swallowed (GEN-005 P3), and messages MUST NOT contain tokens, signed URLs, or request bodies.

Scope: error classification, retries, and propagation in `src/`. User-facing message wording, `server.onError`, the runner exit-code policy, and platform SDK retry settings follow `docs/design/error-handling.md` and get their own rules as those components land (Phases 2–4).

## Do's and Don'ts

### Do

- **DO** throw `new AppError("not_found", "...")` (or another `kind`) for domain failures in `src/lib/`.
- **DO** call `fetchOk("Open-Meteo", url)` instead of `fetch(url)` in `src/lib/`.
- **DO** let `ZodError` propagate; `nonRetryable` classifies it.
- **DO** write step `execute` as `getX(input).catch(nonRetryable)` when the step has `retries`.
- **DO** set `retries` only on idempotent steps that read from a remote service, with a `retryConfig.delay` on the workflow.
- **DO** add an L3 test with an erroring mock stream for every step that calls an agent.
- **DO** test both a retried failure (`unavailable`: fetch called `retries + 1` times) and a permanent one (`not_found`: fetch called once).

### Don't

- **DON'T** write `throw new Error(` in `src/lib/` (tests excepted).
- **DON'T** call `fetch(` directly in `src/lib/` outside `src/lib/errors.ts`.
- **DON'T** import or construct `MastraNonRetryableError` outside `src/mastra/errors.ts`.
- **DON'T** wrap `agent.stream`/`agent.generate` in another retry loop, or set `retries` on a step that calls an agent.
- **DON'T** retry a write tool (create, post, update) automatically.
- **DON'T** catch an error only to log it and rethrow; log once where it is handled.

## Implementation Pattern

```ts
// src/lib/open-meteo.ts — classify at the source
async function fetchJson<T>(url: string, schema: z.ZodType<T>): Promise<T> {
  const response = await fetchOk("Open-Meteo", url); // timeout + AppError on HTTP/network failure
  return schema.parse(await response.json()); // ZodError propagates
}
if (!place) throw new AppError("not_found", `Location '${location}' not found`);

// src/mastra/workflows/weather-workflow.ts — retry transient, fail fast on permanent
const fetchWeather = createStep({
  // ...schemas
  retries: 2,
  execute: async ({ inputData }) => getForecast(inputData.city).catch(nonRetryable),
});
```

Bad: `throw new Error("Location not found")` in `src/lib/` (unclassified), or `.catch(() => fallback)` in a step (swallows the failure and reports success).

## Consequences

### Positive

- **Correct retries**: transient failures recover; permanent ones fail on the first attempt.
- **Bounded latency**: every `src/lib/` HTTP call has a timeout.
- **No retry amplification**: one retrying layer per call path.
- **ARCH-001 intact**: `src/lib/` stays free of `@mastra/*`; the Mastra mapping lives in one file.
- **Honest workflow status**: a failed model stream marks the step `failed`, guarded by a test.
- **Testable**: kinds and retry counts are asserted in L1/L3 tests (GEN-004).

### Negative

- **Extra vocabulary**: contributors learn ten `kind` values.
- **Wrapper indirection**: `fetchOk` hides `fetch`, so per-call options (headers, method) must be added to it as clients need them.
- **Retry delay in tests**: retry tests wait for `retryConfig.delay`.

### Risks

- **Misclassification** (e.g., a 400 that is actually transient) stops a recoverable call. **Mitigation:** the status-to-kind map is unit-tested in `src/lib/errors.test.ts`; change it there with a test.
- **Grep-based rules miss aliased calls** (`const f = fetch`). **Mitigation:** code review checks new HTTP clients; promote to an AST rule in `.archgate/lint/oxlint.js` if evasions appear.
- **SDK clients retry internally** (Slack, Octokit) and break the one-layer budget. **Mitigation:** when each SDK is added, its retry setting is configured per `docs/design/error-handling.md` §6 and reviewed.

## Compliance and Enforcement

### Automated enforcement

- `BE-002-error-handling.rules.ts`:
  - `lib-throws-app-error`: no `throw new Error(` in non-test `src/lib/**/*.ts`.
  - `lib-fetch-via-helper`: no `fetch(` in non-test `src/lib/**/*.ts` except `src/lib/errors.ts`.
  - `non-retryable-single-site`: `MastraNonRetryableError` appears only in `src/mastra/errors.ts`.
- GEN-005 P3 lint rules (`no-empty`, `only-throw-error`, `ai-guard/no-catch-without-use`) block swallowed errors.

### Manual enforcement

Reviewers MUST verify that new steps with `retries` are idempotent reads, that no step calling an agent sets `retries`, that write tools have no automatic retry, and that error messages carry no secrets.

### Exceptions

Exceptions require lead architect approval, documented as a separate ADR.

## References

- [Mastra Boundary Schemas](./BE-001-mastra-boundary-schemas.md)
- [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md)
- [Test Strategy for Agent-Driven Development](./GEN-004-test-strategy-for-agent-driven-development.md)
- [Lint Rules Against Vibe-Coding Failure Modes](./GEN-005-lint-rules-against-vibe-coding-failure-modes.md)
- `docs/design/error-handling.md`
- [Mastra workflow error handling](https://mastra.ai/docs/workflows/error-handling)
- [Mastra model fallbacks](https://mastra.ai/models)

---
id: BE-001
title: Mastra Boundary Schemas
domain: backend
rules: true
files:
  - "src/**"
---

# Mastra Boundary Schemas

## Context

Mastra tools, workflow steps, and workflows sit on trust boundaries: an LLM chooses tool arguments, steps pass data to each other, and `src/lib/` clients receive JSON from external APIs. TypeScript types vanish at runtime, so a type annotation or `as` cast on such data asserts a shape nobody checked.

Pain points without boundary schemas:

1. **LLM-shaped inputs**: a model may call a tool with missing or mistyped arguments; without an `inputSchema`, `execute` runs on garbage.
2. **Unchecked API responses**: `(await res.json()) as WeatherResponse` compiles but crashes later with a confusing `undefined` error when the API changes.
3. **Opaque step contracts**: without `outputSchema`, the next workflow step and Studio cannot know the data shape.
4. **Wasted tokens**: agents produce clearer tool calls when tools publish schemas with `.describe()` text.

Alternatives considered:

- **TypeScript types only**: zero runtime cost, zero runtime safety.
- **Hand-written type guards**: safe but verbose and easy to get subtly wrong.
- **Valibot / ArkType**: smaller or faster, but Mastra's `createTool`, `createStep`, and `createWorkflow` consume Zod schemas natively.
- **Zod schemas at every boundary** (chosen): one schema gives runtime validation, inferred types, and LLM-facing descriptions.

For sandbox-for-software-factory, every agent-facing and network-facing value MUST be validated where it enters the system. Related: [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md), [TypeScript Code Harness](./GEN-002-typescript-code-harness.md).

## Decision

- Every `createTool`, `createStep`, and `createWorkflow` call MUST declare both `inputSchema` and `outputSchema` as Zod schemas.
- Tool and workflow input fields MUST use `.describe()` so the model receives argument documentation.
- External data (HTTP responses, environment-derived JSON) in `src/lib/` MUST be parsed with a Zod schema (`schema.parse(await response.json())`), never cast with `as`.
- HTTP helpers MUST check `response.ok` before parsing and throw an error that names the status.

Scope: runtime validation at Mastra and network boundaries. Internal function-to-function calls rely on TypeScript types.

## Implementation Pattern

```ts
// src/lib/open-meteo.ts — parse, don't cast
async function fetchJson<T>(url: string, schema: z.ZodType<T>): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Open-Meteo request failed with HTTP ${response.status}: ${url}`);
  }
  return schema.parse(await response.json());
}

// src/mastra/tools/weather-tool.ts — schemas on both sides, thin execute
export const weatherTool = createTool({
  id: "get-weather",
  description: "Get current weather for a location",
  inputSchema: z.object({ location: z.string().describe("City name") }),
  outputSchema: currentWeatherSchema,
  execute: async (inputData) => getCurrentWeather(inputData.location),
});
```

Bad: `const data = (await response.json()) as WeatherResponse;` (no runtime check, flagged by `typescript/no-unsafe-type-assertion`).

## Do's and Don'ts

### Do

- **DO** declare `inputSchema` and `outputSchema` on every `createTool`, `createStep`, and `createWorkflow`.
- **DO** add `.describe("...")` to every tool and workflow input field.
- **DO** parse external JSON with `schema.parse(...)` in `src/lib/`.
- **DO** check `response.ok` and include the HTTP status in the thrown error.
- **DO** derive types from schemas with `z.infer<typeof schema>` where both are needed.
- **DO** define the shape once per boundary value and reuse it: either derive the `src/lib/` TypeScript interface from the Zod schema (`z.infer`), or export the schema from `src/lib/` and pass the same object as a tool/step `outputSchema` — never hand-write a second, parallel schema or interface for the same data.

### Don't

- **DON'T** cast `response.json()` or other `unknown` data with `as`.
- **DON'T** omit `outputSchema` because the return type "is obvious".
- **DON'T** use `z.any()` or `z.unknown()` as a tool or step schema.
- **DON'T** catch and swallow `ZodError`; let it fail the tool call with its message.

## Consequences

### Positive

- **Runtime safety:** malformed LLM arguments and API responses fail fast with a precise Zod error.
- **Better tool calls:** schema descriptions guide the model's argument construction.
- **Single source of truth:** one schema yields validation, types, and documentation.
- **Studio visibility:** Studio renders input forms and output shapes from the schemas.

### Negative

- **Boilerplate:** every primitive declares two schemas.
- **Runtime cost:** parsing adds overhead on each call (negligible next to network and LLM latency).
- **Duplication risk:** output schemas and `src/lib/` interfaces can drift apart. Observed in the initial implementation: `weather-tool.ts`'s `outputSchema` and `weather-workflow.ts`'s `forecastSchema` each hand-duplicated the field list of a `src/lib/open-meteo.ts` interface instead of sharing one definition.

### Risks

- **Schemas drift from `src/lib/` return types.** **Mitigation:** Mastra types `execute` against `outputSchema`, so tsc fails when the lib return type no longer matches.
- **Overly loose schemas (`z.string()` for everything).** **Mitigation:** reviewers check that schemas encode real constraints (`.min()`, enums, `.int()`), and tests cover schema rejection paths.

## Compliance and Enforcement

### Automated enforcement

- oxlint `archgate/require-io-schemas` (`.archgate/lint/oxlint.js`): reports `createTool` / `createStep` / `createWorkflow` calls missing `inputSchema` or `outputSchema`.
- oxlint `typescript/no-unsafe-type-assertion` and `typescript/no-unsafe-*` (type-aware) flag casts of `unknown` data.
- `BE-001-mastra-boundary-schemas.rules.ts`:
  - `io-schema-lint-enabled`: `archgate/require-io-schemas` stays enabled as an error.
  - `no-json-cast`: no `.json()) as` casts in `src/`.

### Manual enforcement

Reviewers MUST verify that new tool inputs have `.describe()` text and that schemas are as narrow as the data allows.

### Exceptions

Exceptions require lead architect approval, documented as a separate ADR.

## References

- [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md)
- [TypeScript Code Harness](./GEN-002-typescript-code-harness.md)
- [Lint Suppression Policy](./GEN-003-lint-suppression-policy.md)
- [Mastra tools](https://mastra.ai/docs/tools-mcp/overview)
- [Zod](https://zod.dev)

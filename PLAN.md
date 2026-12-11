# PLAN: TypeScript Code Harness

Goal: make every change to this repo (human or agent) pass a fast, deterministic gate that enforces quality and maintainability, and route recurring rules into Archgate ADRs so they are enforced by tools rather than prose.

Current state: Bun 1.2.17, TypeScript 5.9, Mastra scaffold in `src/mastra/`, oxlint 1.97 (correctness=error, suspicious=warn), empty `.archgate/lint/oxlint.js` plugin, `tsc --noEmit`, no tests, no formatter, no hooks, no CI.

## Principles (from research)

1. **Enforcement hierarchy**: types > lint > tests > gates (hooks/CI) > prose. A rule that only lives in `CLAUDE.md` is the weakest form; promote it to a tool whenever possible.
2. **Guides + sensors**: ADRs/CLAUDE.md steer before acting (feedforward); lint/typecheck/tests/archgate check correct after acting (feedback). Need both.
3. **All errors, no warnings**: agents ignore warnings. Every enabled rule is `error`; anything not worth failing on is `off`.
4. **One command**: `bun run validate` chains everything, fail-fast, in cheapest-first order.
5. **Silent success, verbose failure**: tool output on pass is minimal; failures name the rule ID, file, and fix.
6. **Ratchet, never weaken**: coverage floors and baselines only go up; agents must not disable rules, delete tests, or loosen types to pass.

## Target toolchain

| Layer      | Tool                                                      | Why                                                                                                     |
| ---------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Types      | `tsc` (strict+)                                           | Highest-leverage, zero runtime cost                                                                     |
| Lint       | oxlint + type-aware backend (`tsrs` or `oxlint-tsgolint`) | Already installed; 60/62 typescript-eslint type-aware rules incl. `no-floating-promises`, `no-unsafe-*` |
| ADR lint   | `.archgate/lint/oxlint.js` (`archgate/*` rules)           | AST-level enforcement of ADRs                                                                           |
| ADR check  | `archgate check` (`*.rules.ts`)                           | File/structure-level ADR enforcement                                                                    |
| Format     | oxfmt                                                     | Same Oxc toolchain, Prettier-compatible                                                                 |
| Tests      | `bun test` + `bunfig.toml` coverage threshold             | Built into Bun, no new runner                                                                           |
| Dead code  | knip                                                      | Unused files, exports, dependencies                                                                     |
| Agent gate | Claude Code hooks (PostToolUse, Stop)                     | Feedback inside the agent loop                                                                          |
| Git gate   | lefthook (pre-commit / pre-push)                          | Same gate for humans; hooks can be skipped, so CI mirrors it                                            |

Rejected for now (YAGNI): dependency-cruiser (single small app; `import/no-cycle` + archgate rules cover boundaries), commitlint, turbo/syncpack (not a monorepo), mutation testing (no tests yet), Vitest/Prettier/ESLint (duplicates of Bun/oxfmt/oxlint).

## Phases

### Phase 1 — Strict TypeScript

- `tsconfig.json`: keep `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`; add `exactOptionalPropertyTypes`, `isolatedModules`, `noImplicitReturns`, `noUnusedLocals`, `noUnusedParameters`, `noPropertyAccessFromIndexSignature`, `noFallthroughCasesInSwitch`.
- Scope `include` to `["src", ".archgate/**/*.ts"]` (type-aware oxlint warns against implicit/broad includes); drop `jsx` (no JSX).
- Fix resulting errors in the Mastra scaffold. Risk: `exactOptionalPropertyTypes` can clash with third-party types; if Mastra types break, turn only that flag off and record why in the ADR.

Done when: `bun run typecheck` passes with the new flags.

### Phase 2 — Lint: type-aware oxlint, all errors

- Install type-aware backend (verify current package: `tsrs` vs `oxlint-tsgolint`); set `options.typeAware: true` in root `.oxlintrc.json`.
- Categories: `correctness`, `suspicious`, `perf` = `error`; `pedantic`/`style` off by default, opt in to individual rules.
- Plugins: `typescript`, `unicorn`, `oxc`, `import`, `promise`.
- Explicit rules (verify names against `node_modules/oxlint/configuration_schema.json`):
  - Safety: `typescript/no-explicit-any`, `typescript/no-floating-promises`, `typescript/no-misused-promises`, `typescript/no-unsafe-assignment|call|member-access|return|argument`, `typescript/switch-exhaustiveness-check`, `typescript/no-non-null-assertion`, `typescript/consistent-type-imports`.
  - Maintainability caps: `eslint/complexity` (≈10), `eslint/max-depth` (3), `eslint/max-params` (3), `eslint/max-lines` (300), `eslint/max-lines-per-function` (60).
  - Structure: `import/no-cycle`, `import/no-default-export` (except config files via `overrides`), `eslint/no-console` (use Mastra logger).
- `overrides` for `*.test.ts` (relax caps) and config files.
- Ban inline disables without reason: `eslint/no-warning-comments` is not it — instead add an `archgate/no-unexplained-disable` rule in Phase 5.

Done when: `bun run lint` passes on the scaffold with zero warnings configured.

### Phase 3 — Format, tests, dead code

- oxfmt: `bun add -d oxfmt`; `format` and `format:check` scripts; keep default `printWidth` 100.
- Tests: `bunfig.toml` with `[test] coverage = true`, `coverageThreshold = { lines = 0.8, functions = 0.8 }`, `coverageSkipTestFiles = true`. Co-locate tests as `*.test.ts`. Add first tests for `weather-tool` (mock `fetch`) and the workflow steps.
- knip: `bun add -d knip`; `knip.json` with entry `src/mastra/index.ts`; Mastra plugin if supported, else explicit entries.

Done when: `bun run format:check`, `bun test`, `bun run knip` all pass.

### Phase 4 — Single gate + hooks

- `package.json`: `"validate": "bun run format:check && bun run typecheck && bun run lint && bun run knip && bun test && archgate check"`.
- Claude Code (`.claude/settings.json`, committed):
  - `PostToolUse` on `Edit|Write`: `oxlint <edited file>` → block with rule output on failure.
  - `Stop`: `bun run validate` → block "done" until clean.
- lefthook (`bun add -d lefthook`): pre-commit = oxfmt + oxlint on staged files; pre-push = `bun run validate`.
- CI (GitHub Actions, once a remote exists): `bun install --frozen-lockfile && bun run validate`.
- `CLAUDE.md`: "run `bun run validate`; fix failures, never disable rules, delete tests, or weaken types to pass."

Done when: an intentional violation is blocked by the PostToolUse hook, the Stop hook, and pre-push.

### Phase 5 — Archgate governance

Replace `GEN-001-example.md` with real ADRs (via `archgate:adr-author`), each with automated enforcement where possible:

| ADR      | Decision                                                                                                              | Enforcement                                                                              |
| -------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| ARCH-001 | Mastra on Bun; all primitives registered in `src/mastra/index.ts`; folder layout `agents/ tools/ workflows/ scorers/` | `*.rules.ts`: file in a primitive folder must be imported by `index.ts`                  |
| GEN-002  | Code harness: tools above, `bun run validate` is the gate, all rules are errors                                       | `*.rules.ts`: `.oxlintrc.json` has no `warn` severities; `tsconfig` strict flags present |
| GEN-003  | Lint suppression policy: disables need a reason, no file-wide disables                                                | `archgate/no-unexplained-disable` in `.archgate/lint/oxlint.js`                          |
| BE-001   | Tool/workflow inputs and outputs are Zod schemas; no `any` across boundaries                                          | `archgate/tool-requires-schema` oxlint rule on `createTool`/`createStep` calls           |

Rule messages must state the fix (they are prompts for the agent).

Done when: `archgate check` runs ≥1 rule per ADR and passes; each oxlint `archgate/*` rule has a failing fixture.

## Order and verification

Phases are sequential; each ends with `bun run validate` (or the subset that exists) green. Phase 1–2 are the highest value and should land first.

## Open questions

1. Type-aware backend: `tsrs` (faster, newer) or `oxlint-tsgolint` (longer track record)? Default: `tsrs`.
2. Coverage floor 80% from the start, or start at current coverage and ratchet up?
3. Is there a Git remote / CI target (GitHub Actions)?
4. Commit `.claude/settings.json` hooks for the team, or keep them local?

## Sources

- [Harness engineering — Martin Fowler](https://martinfowler.com/articles/exploring-gen-ai/harness-engineering.html)
- [Harness engineering for TypeScript — analogue.computer](https://www.analogue.computer/blog/harness-engineering-typescript)
- [Codebase design for AI agents — SitePoint](http://www.sitepoint.com/codebase-design-for-ai-agents)
- [Engineering the harness — Thoughtworks](https://www.thoughtworks.com/insights/blog/architecture/engineering-the-harness-a-practical-pattern-for-reliable-coding-agents)
- [AI-native harness — ainativesoftware.engineering](https://ainativesoftware.engineering/harness)
- [agentic-guardrail-ts (reference implementation)](https://github.com/Avinava/agentic-guardrail-ts)
- [Claude Code best practices — Anthropic](https://www.anthropic.com/engineering/claude-code-best-practices)
- [Oxlint type-aware linting](https://oxc.rs/docs/guide/usage/linter/type-aware) · [tsrs announcement](https://oxc.rs/blog/2026-11-17-faster-type-aware-linting-with-tsrs) · [config reference](https://oxc.rs/docs/guide/usage/linter/config-file-reference.html) · [JS plugins](https://oxc.rs/docs/guide/usage/linter/js-plugins.html)
- [Oxfmt](https://oxc.rs/docs/guide/usage/formatter)
- [TSConfig reference](https://www.typescriptlang.org/tsconfig) · [TS 5.9 release notes](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-9.html)
- [Bun coverage threshold](https://bun.com/docs/guides/test/coverage-threshold) · [Bun test configuration](https://bun.com/docs/test/configuration)
- [Knip](https://knip.dev/overview/getting-started)

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Stack

[Mastra](https://mastra.ai) AI framework, TypeScript, Bun as package manager/script runner/test runner. Harness: oxlint (type-aware) + oxfmt + knip + `bun test` with a coverage floor, gated by `bun run validate`.

## Commands

- `bun install` — install dependencies (lockfile: `bun.lock`; no npm/yarn/pnpm).
- `bun run dev` — `mastra dev`: Studio + REST API at http://localhost:4111 (`/api/agents`, etc.), hot reload.
- `bun run build` / `bun run start` — `mastra build` / `mastra start`: bundle and run `.mastra/output/`.
- `bun run validate` — the full gate: format:check → typecheck → lint → knip → test → test:oracles → test:diff-coverage → test:integrity → test:specs → `archgate check`. Run this before considering any task done. The last two compare against `origin/main` (fetch it first).
- `bun run typecheck` — `tsc --noEmit`.
- `bun run lint` — oxlint (`.oxlintrc.json`); lint one file with `bunx oxlint <path>`.
- `bun run format` / `bun run format:check` — oxfmt.
- `bun run test` — `bun test --randomize ./src ./scripts ./.archgate` with coverage and lcov (`bunfig.toml`; floor only ever rises).
- `bun run test:diff-coverage` / `bun run test:integrity` — changed lines tested ≥ 90%; no deleted tests, dropped `expect(`, or lowered thresholds (`scripts/`, GEN-004).
- `bun run test:specs` — BDD spec check: intent, plan link, one ID and a When/Then per scenario, and a proof for each (`scripts/spec-check.ts`, GEN-007).
- `bun run test:mutate:changed` / `bun run test:mutate` — StrykerJS on changed source files / everything (`stryker.config.json`, report in `reports/mutation/`).
- `bun run knip` — unused files/exports/dependencies.

Bun enforces `coverageThreshold` per file, not on the total. A CLI in `scripts/` therefore exports `run(argv, cwd)` and ends with `if (import.meta.main) await cli(run)` (`scripts/repo.ts`), so its tests call `run` in-process against a fixture git repo; a spawned process counts no coverage.

Copy `.env.example` to `.env` and set `OPENAI_API_KEY` before calling agents. Run `docker compose up -d` (local Postgres) before `bun run dev`. Expose webhooks for Slack/Linear with `cloudflared tunnel --url http://localhost:4111`.

## Workflow (GEN-007, plan: `docs/exec-plans/active/dev-workflow-and-quality.md`, spec: `specs/dev-workflow/quality-gates.feature`)

1. **Explore**: `archgate review-context`, the plan, the code; probe real behavior.
2. **Spec**: write or extend an exec plan from `docs/exec-plans/TEMPLATE.md` (slices, decision log) and its Gherkin feature in `specs/<area>/`: `@plan:<plan>` tag, intent (`In order to` / `As a` / `I want`), one `Rule:` per slice, declarative scenarios tagged `@<CODE>-<slice>-<n>`. Get the scenarios approved.
3. **Red**: write each scenario's proof first, carrying its ID: `test("<ID>: …")`, an oracle law, or an eval case. `bun run test:specs` fails while a scenario has no proof.
4. **Implement** the smallest change that turns it green.
5. **Verify**: `bun run validate`, `bun run test:mutate:changed`, then the `verifier` subagent (`.claude/agents/verifier.md`) with the plan path and slice.
6. **Ship**: PR; CI adds the mutation job. Move a finished plan to `docs/exec-plans/completed/`.

A `PreToolUse` hook blocks agent edits that remove an `expect(` or add `.skip`/`.only` in a test. If a test really must change, stop and ask the human.

## Architecture

- `src/mastra/index.ts` is the single `Mastra` instance; every agent, workflow, tool, and scorer must be registered here to appear in Studio/API.
- `src/mastra/{agents,tools,workflows}/` hold Mastra primitives only — thin wiring of schemas/instructions into `src/lib/`.
- `src/lib/` is framework-agnostic (no `@mastra/*` imports): HTTP clients, parsing, domain logic, unit-tested without a Mastra runtime.
- Storage is a `MastraCompositeStore`: Postgres via `DATABASE_URL` (docker-compose locally, Cloud SQL when deployed) for default data, DuckDB for the local observability domain. Deployment context is read from platform env vars, not `NODE_ENV` (dev sets `NODE_ENV=development` on Cloud Run): `K_SERVICE` is set on the Cloud Run service (no localhost DB fallback, no DuckDB — DATA-001), `CLOUD_RUN_JOB` on Job executions (runner must use `InMemoryStore` — SEC-001). Tracing goes to Langfuse when `LANGFUSE_PUBLIC_KEY`/`LANGFUSE_SECRET_KEY` are set. Don't add `@opentelemetry/*` as direct deps: they're transitive via `@mastra/langfuse`, and a direct `@opentelemetry/api@1.10` breaks many `<1.10` peer ranges (and knip flags them unused). Target architecture: `OVERVIEW.md`.
- A test that needs to resolve a primitive by registry key (`mastra.getAgent(...)`) builds its own hermetic `new Mastra({ ..., storage: new InMemoryStore() })` fixture with matching keys — importing `src/mastra/index.ts` opens the real LibSQL/DuckDB files. Mastra's own mock models (`@mastra/core/test-utils/llm-mock`) don't typecheck under `exactOptionalPropertyTypes`; hand-roll a minimal AI SDK v2 model object instead (see `src/mastra/workflows/weather-workflow.test.ts`).

## Governance (Archgate)

Architecture Decision Records in `.archgate/adrs/` are binding rules for all code. Claude Code runs as the `archgate:developer` agent (`.claude/settings.local.json`).

- `archgate adr list` / `archgate adr show <id>` — read ADRs before writing code (the list is the source of truth; don't duplicate it here).
- Lint rules that target vibe-coding failure modes, and the approved ESLint plugins run through oxlint `jsPlugins`, are in GEN-005. A new rule must map to a failure mode, be probed to fire from the project config, and have its hit count measured.
- `archgate review-context` — condensed ADR briefings for changed files.
- `archgate check` — run automated ADR rules (companion `*.rules.ts` files); also runs as part of `bun run validate`.
- Two enforcement layers: `archgate check` (`*.rules.ts`) and `.archgate/lint/oxlint.js`, an oxlint JS plugin (`archgate/<rule>` rules, loaded via `jsPlugins`) for AST-level ADR rules — tested against fixtures in `.archgate/lint/fixtures/` by `.archgate/lint/oxlint.test.ts`.
- `.archgate/rules.d.ts` is generated by archgate and gitignored.

## Infrastructure (INFRA-001)

`infra/terraform/`: `bootstrap/` (one-time, local state, creates the env's GCS state bucket) → `modules/{registry,sql,secrets,iam,run}/` (one concern each, no `backend`/`provider` block) → `envs/{dev,prod}/` (composes the modules; owns `provider`/`backend "gcs" {}`, configured via a gitignored `backend.hcl`). Every module has `tests/*.tftest.hcl` using `mock_provider` — hermetic, no GCP credentials; run via `terraform init -backend=false && terraform validate && terraform test` (also `.github/workflows/ci.yml`'s `terraform` job). Full reasoning: `infra/terraform/README.md`, [INFRA-001](.archgate/adrs/INFRA-001-terraform-infrastructure-layout-and-testing.md).

Writing a `.tftest.hcl`: a `run` block needs `command = apply` (not `plan`) to resolve a computed attribute (`random_password.result`, a `connection_name`, a `for_each` map keyed by a secret's own id) into an assertion — under `mock_provider` these stay "known after apply" at `plan` time even though nothing real gets created. When one resource's computed attribute feeds a format-validated argument on _another_ resource (e.g. a service account's `.name`/`.email` into a `*_iam_member`), add a file-level `override_resource { target = ...; values = {...} }` with realistic values, or `apply` fails provider-side schema validation on the mock's fake string. An assertion can only reach a module's declared `output`s, never `module.x.<resource>.<attr>` inside it — expose a `local` + `output` in the env root instead.

## Harness enforcement points (GEN-002)

The same `bun run validate` gate runs at: edit time (`.claude/hooks/lint-edited-file.sh`, a `PostToolUse` hook), stop time (`.claude/hooks/validate-on-stop.sh`, a `Stop` hook with a 3-attempt loop guard), git (`lefthook.yml`: pre-commit format+lint, pre-push validate), and CI (`.github/workflows/ci.yml`). Never weaken `tsconfig.json` strict flags, lower the coverage floor, or set an oxlint rule to `"warn"` to get a green gate — fix the code instead. The edit-time hook lints each file after every single Edit, so adding a symbol's usage before its `import` reports type-aware `no-unsafe-*` errors on an `error` type; add the import first (or in the same Edit).

<!-- BEGIN @tanstack/oracles (template 5) -->

## Oracle tests

This repository tests its design with `@tanstack/oracles`. An oracle
captures the code's design as laws and enforces them against an independent
model. Work oracle first, production second.

**Who owns what.** The laws belong to the people who maintain this
repository: what the code promises, the authority for each promise, and its
limits. Propose a law, but do not adopt or change one without their
approval. The production code that the oracles own is yours. Whenever you
change it, do a good job, not a minimal or lazy one: the fast, small,
elegant version, as an optimizing compiler for the oracle would write it.
Anything that keeps every oracle passing is allowed, so a big refactor is
fine when it makes the code better; the oracle is the review. Keep it in
proportion to the task: improve the code the work touches, and when you see
a larger win elsewhere, offer it instead of turning the task into a long
optimization project.

**How the work goes.**

- **Probe first.** Before you propose anything, call the real code with
  small scripts and show what they print. Every law and every finding comes
  with a probe that can be rerun.
- **Propose the laws, then build only the approved ones.** Each law is a
  "For every …" sentence with where its promise is written: the docs, a
  test, or a maintainer's decision. A question nobody has decided is fine:
  state it as a limit.
- **Red first, like TDD, but the oracle goes red.** A bug becomes a law and
  a history that fail on the unchanged code. Then fix production at once,
  and show the run going green.
- **Never weaken or quarantine an oracle:** no skip, no `test.fails`, no
  loosened expectation, no switch that turns a check off.
- **Build the strongest model the laws need.** Compare every observable
  result they speak about. The model states the rule a user relies on,
  never the code's algorithm, even when the docs describe that algorithm.
  Give each law a calibration: a wrong answer the check must reject.
- **Run the oracles only through the gap check, never Vitest alone.** It
  prints each owner file's result first, then each gap as it is judged, and
  ends with one `oracle-gaps: done` line. A run
  can take minutes: start it in the background with output to a log at a
  path of its own (never a fixed path under `/tmp`), and read the new lines
  every few seconds, acting on a failure first. Stop a
  run only by the process ID you recorded, never by name.
- **Green is not done.** A gap is a change to code a property lists that no
  law notices. Code no property lists is uncovered design: report it and ask
  whether to design it now. Never narrow an `owns` list to remove a gap.
  There are no equivalent mutants: never call one equivalent.
  Widen the histories or the check until the oracle sees it, and keep going
  until a bug or a design question turns up.
- **Report classes of bugs:** the rule broken, and the measured share of
  generated inputs that break it. Never call one minor.

**Skills.**

- To explore an area of the code (or the whole repository), find where an
  oracle would help, or propose a new one, read
  `node_modules/@tanstack/oracles/skills/oracles-explore/SKILL.md` in full
  and follow it.
- Before you create or change an oracle, or change production code that an
  oracle owns, read `node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md`
  in full and follow it.
- Before you review oracle work, read
  `node_modules/@tanstack/oracles/skills/oracles-review/SKILL.md` in full.
- Before you act on review findings, read
  `node_modules/@tanstack/oracles/skills/oracles-evaluate-review/SKILL.md` in
  full.
- Lint each oracle file and each changed production file after you edit it
  (`bunx oxlint <path>`; the `oracle/*` rules run inside oxlint, GEN-006).
  Fix every report. Do not disable a rule.
- Typecheck each oracle file after you edit it (Vitest strips types without
  checking them): `bun run typecheck`.
- Oracle files: `oracles/**/*.oracle.ts`. Gap check: `bun run oracles:gaps -- --source <src/file.ts> --seed <n>`.

<!-- END @tanstack/oracles -->

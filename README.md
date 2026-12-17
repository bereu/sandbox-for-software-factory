# sandbox-for-software-factory

## Overview

This is a prototype "software factory" built on [Mastra](https://mastra.ai) (TypeScript, Bun). Users talk to it from Slack or Linear. It replies on the same platform, takes actions across platforms (for example, it can open a Linear issue from a Slack thread), and runs coding agents in a sandbox for repository work. The target deployment is GCP Cloud Run with Cloud SQL Postgres, and tracing and evals go to Langfuse. The full design is in [OVERVIEW.md](OVERVIEW.md).

Layout:

- `src/mastra/index.ts` is the single `Mastra` instance. Every agent, workflow, tool, and scorer is registered here.
- `src/mastra/{agents,tools,workflows}/` contains Mastra primitives as thin wiring only.
- `src/lib/` holds framework-agnostic domain logic and must not import `@mastra/*`.
- `infra/terraform/` contains GCP infrastructure (bootstrap, modules, and the dev and prod envs). See [infra/terraform/README.md](infra/terraform/README.md).
- `.archgate/adrs/` contains the Architecture Decision Records that govern the code. List them with `archgate adr list`.

## Main commands

```bash
bun install                # install dependencies (Bun only)
cp .env.example .env       # set OPENAI_API_KEY
docker compose up -d       # local Postgres
bun run dev                # Studio + REST API at http://localhost:4111
bun run build              # bundle to .mastra/output/
bun run start              # run the built bundle
```

To expose Slack or Linear webhooks locally, run `cloudflared tunnel --url http://localhost:4111`.

## Testing

```bash
bun run test                 # bun test (random order) with a coverage floor and lcov
bun run test:oracles         # property-based oracle tests (oracles/, Vitest; ADR GEN-006)
bun run test:diff-coverage   # ≥ 90% of changed src/ lines ran in a test (vs origin/main)
bun run test:integrity       # no deleted tests, dropped assertions, or lowered thresholds
bun run test:specs           # BDD specs in specs/*.feature: intent, plan link, a proving test per scenario
bun run test:mutate:changed  # StrykerJS on changed source files (CI: every PR; nightly: full run)
bun run validate             # the full gate: format, typecheck, lint, knip, all of the above but mutation, archgate check
```

Individual checks: `bun run typecheck`, `bun run lint` (oxlint), `bun run format:check` (oxfmt), `bun run knip`, and `archgate check` (ADR rules).

While changing code an oracle owns, run the gap check: `bun run oracles:gaps -- --source <src/file.ts> --seed <n>`.

How work flows from spec to merged PR (exec plans plus Gherkin specs with intent, red-first proofs, the verifier subagent): see the Workflow section of `CLAUDE.md` and `docs/exec-plans/active/dev-workflow-and-quality.md`.

Run `bun run validate` before you consider any change done. The same gate runs from the Claude Code hooks, lefthook (format and lint on pre-commit, validate on pre-push), and CI.

For Terraform module tests, which are hermetic and need no GCP credentials, run this in a module or env directory:

```bash
terraform init -backend=false && terraform validate && terraform test
```

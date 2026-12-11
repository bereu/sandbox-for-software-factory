# PLAN: Repository Structure and Data Management for Vibe Coding

Status: research and plan only, nothing applied. Audit taken 2026-12-11.

Scope, as I read the request:

- **Directory structure**: where code, docs, plans, and scripts live so that agents find things instead of duplicating them.
- **Data**: databases (Mastra's tables and ours), local runtime files, generated artifacts, config and secrets.
- **Updates**: schema changes, Mastra and dependency upgrades, how docs and plans evolve, and git history.

This plan builds on [OVERVIEW.md](../../../OVERVIEW.md) §5 and does not replace it. Decisions already taken there are kept: one repo, `src/lib/<integration>/`, versioned SQL for our own tables, `@mastra/pg` owning its own tables, Zod config in `src/lib/config/`.

## 1. What the research says

**Docs: the instruction file is a map, `docs/` is the system of record.** OpenAI tried one large `AGENTS.md`; it rotted and crowded the context. They moved to a ~100-line map that points into `docs/`, which holds `design-docs/`, `exec-plans/{active,completed}/`, a tech-debt tracker, and `generated/db-schema.md`. Freshness is kept by CI checks and a recurring "doc-gardening" agent ([OpenAI](https://openai.com/index/harness-engineering), [ExecPlans](https://developers.openai.com/cookbook/articles/codex_exec_plans)). Anything not in the repo "effectively doesn't exist" for the agent.

**Code: domain folders, not type bins.** When one feature is spread across `components/`, `services/`, and `utils/`, agents don't find the existing code and write a duplicate ([zalt.me](https://zalt.me/guides/vibe-coding/architect/folder-structure), [jerdaw](https://github.com/jerdaw/agentic-best-practices/blob/main/guides/codebase-organization/codebase-organization.md)). This is the mechanism behind the duplication found in [LINT-PLAN.md](../../../LINT-PLAN.md) P2. Recurring rules:

- Colocate tests next to the code they test.
- Keep the tree 3–4 levels deep at most.
- One concept per file.
- No junk drawers (`utils.ts`, `misc/`, `helpers/`).
- Promote code to a shared folder only when a second feature needs it.
- One way to do each thing, e.g. one client per external API ([vadimall.com](https://vadimall.com/posts/structure-codebase-for-ai-coding-agents-typescript), [swarmz.net](https://swarmz.net/blog/how-to-structure-a-monorepo-for-ai-coding-agents), [Keiran Flynn](https://www.keiranflynn.com/writing/repo-setup-for-coding-agents)).

**Data: migrations are reviewed files, linted deterministically, run before deploy, never destructive in one step.**

- Versioned files in the repo, applied in order, tracked in a table ([Encore](https://encore.dev/articles/postgres-migrations-typescript)).
- Renames and drops go through expand → migrate → contract ([Encore](https://encore.dev/articles/expand-contract-migrations), [Prisma](https://www.prisma.io/dataguide/types/relational/expand-and-contract-pattern)).
- Postgres specifics:
  - Backfill in batches.
  - Set `lock_timeout`.
  - Use `CREATE INDEX CONCURRENTLY` (it cannot run inside a transaction).
  - Add constraints as `NOT VALID`, then validate them separately.
- For agents specifically ([Encore](https://encore.dev/articles/ai-agent-database-migrations), [Factory](https://factory.com/articles/coding-agent-database-migrations), [Prisma](https://www.prisma.io/blog/stop-your-ai-agent-dropping-your-database)):
  - No production credentials in agent environments.
  - A fresh database per PR.
  - Never edit an applied migration.
  - Lint the SQL with a deterministic tool ([Squawk](https://squawkhq.com/), [Atlas](https://atlasgo.io/guides/destructive-change-policy)) rather than letting the model review its own DDL. A Squawk benchmark flagged all 4 dangerous statements tested ([developertoolkit.ai](https://developertoolkit.ai/en/cookbook/database-recipes/migration-patterns)).

## 2. Current state (audit)

| #   | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                 | Severity |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| S1  | **Nothing is committed.** Only `.gitignore` is tracked; everything else is untracked while 3 sessions edit concurrently. There is no history, no rollback, and no reviewable diff.                                                                                                                                                                                                                                                      | Critical |
| S2  | **Runtime data inside the source tree.** `src/mastra/public/` holds `mastra.db`, `mastra.db-shm`, `mastra.db-wal`, and `mastra.duckdb`. Mastra copies `public/` into the build output, so these files ship in the deployable bundle. Cause: `DuckDBStore`'s `path` defaults to the relative `"mastra.duckdb"`, resolved against the dev server's working directory. `mastra.db` is a stale LibSQL file from before the Postgres switch. | High     |
| S3  | **Doc sprawl at the root.** Six Markdown files sit there, and nothing marks which are done (`PLAN.md`), proposed (`LINT-PLAN.md`), in progress (`IMPLEMENTATION.md`), or living (`OVERVIEW.md`). `CLAUDE.md` is turning into a manual.                                                                                                                                                                                                  | Medium   |
| S4  | **No home for migrations or seeds.** OVERVIEW §5.4 requires versioned SQL but names no directory, tool, or naming scheme.                                                                                                                                                                                                                                                                                                               | Medium   |
| S5  | **Mastra and app tables would share the `public` schema**, and Mastra auto-creates tables at runtime (`disableInit` unset), so the production app role needs DDL rights.                                                                                                                                                                                                                                                                | Medium   |
| S6  | **A credential default in code**: `DATABASE_URL` falls back to `postgres:postgres@localhost` (also listed in LINT-PLAN §6).                                                                                                                                                                                                                                                                                                             | Medium   |
| S7  | `src/lib/` is flat (`open-meteo.ts`). Fine today, but OVERVIEW adds `linear/`, `slack/`, `github/`, `runs/`, and `config/` next, with no folder rule yet.                                                                                                                                                                                                                                                                               | Low      |

## 3. Target layout

```
.
├── CLAUDE.md              # map, ≤100 lines: commands, where things live, links into docs/
├── README.md              # humans: what this is, how to run it
├── docs/
│   ├── ARCHITECTURE.md    # living system overview (today's OVERVIEW.md)
│   ├── exec-plans/
│   │   ├── active/        # plans in flight (this file, LINT-PLAN, IMPLEMENTATION)
│   │   └── completed/     # finished plans, date-prefixed (PLAN.md → 2026-12-11-typescript-harness.md)
│   ├── tech-debt.md       # known debt, one line each, linked from PRs
│   └── generated/         # never hand-edited; regenerated in CI (db-schema.md)
├── .archgate/adrs/        # binding decisions (unchanged)
├── src/
│   ├── mastra/            # thin primitives (ARCH-001); tools/ may group by domain: tools/linear/*.ts
│   ├── lib/
│   │   ├── <domain>/      # open-meteo/, linear/, slack/, github/, runs/, config/, db/
│   │   │   ├── index.ts   # the domain's public API; other domains import only this
│   │   │   └── *.ts + *.test.ts
│   └── runner.ts          # later (OVERVIEW §6)
├── db/
│   ├── migrations/        # YYYYMMDDHHMMSS_<verb>_<object>.sql, append-only
│   ├── seeds/             # dev/test only, idempotent
│   └── schema.sql         # dumped after migrate; committed; CI fails on drift
├── evals/                 # Langfuse experiments (OVERVIEW)
├── infra/terraform/       # (OVERVIEW)
├── scripts/               # named one-off ops scripts (backfills), each with a header comment
├── .data/                 # gitignored local runtime data (DuckDB, scratch); never under src/
└── docker-compose.yml
```

Structure rules:

1. A new integration gets a folder under `src/lib/<domain>/`. Code outside a domain imports only its `index.ts`.
2. No `utils.ts`, `helpers.ts`, `misc/`, or `common/`. A helper lives in the domain that uses it. Promote it to a shared domain on the second use.
3. Nesting is at most 4 levels under `src/`.
4. Root Markdown is limited to `CLAUDE.md` and `README.md`. Plans start in `docs/exec-plans/active/` and move to `completed/` in the PR that finishes them, matching your installed `implement-feature` skill.
5. `CLAUDE.md` points to docs and does not duplicate them. A PR that changes the structure updates the map in the same PR.

## 4. Data management

| Data                                            | Owner           | Lives in                                                                                             | Changes via                            | Verified by                                        |
| ----------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------- |
| App tables (`runs`, `tenants`, `installations`) | us              | Postgres schema `app`                                                                                | `db/migrations/*.sql`                  | Squawk lint, `db/schema.sql` drift check, tests    |
| Mastra tables (memory, threads, snapshots)      | `@mastra/pg`    | Postgres schema `mastra` (`schemaName: "mastra"`)                                                    | Mastra version bump + `mastra migrate` | Upgrade PR runs the gate on a fresh DB             |
| Local observability                             | Mastra / DuckDB | `.data/observability.duckdb` (absolute path from config)                                             | Disposable, delete anytime             | Archgate rule: no DB files under `src/`            |
| Production traces, scores, eval datasets        | Langfuse        | Langfuse Cloud (OVERVIEW D12)                                                                        | Exporter / Langfuse UI                 | n/a                                                |
| Eval fixtures                                   | us              | `evals/`                                                                                             | PR                                     | `bun run eval`                                     |
| Test data                                       | us              | Colocated fixtures plus `InMemoryStore` (GEN-004)                                                    | PR                                     | `bun run test`                                     |
| Dev seed data                                   | us              | `db/seeds/` (idempotent `INSERT … ON CONFLICT DO NOTHING`)                                           | PR                                     | Seed runs in CI after migrate                      |
| Config and secrets                              | us              | Env vars, parsed once by Zod in `src/lib/config/`; names in `.env.example`; values in Secret Manager | PR (names) / Secret Manager (values)   | Boot fails fast; no defaults that hold credentials |
| Generated docs                                  | CI              | `db/schema.sql`, `docs/generated/db-schema.md`                                                       | Regenerated, never hand-edited         | `git diff --exit-code` in CI                       |

Migration conventions:

- **Tool**: plain `.sql` files with [dbmate](https://github.com/amacneil/dbmate). It installs from npm (`dbmate`, 786k/week, released 2026-12-09) and supports `-- migrate:up` / `-- migrate:down` markers, `dbmate dump` to `db/schema.sql`, and `--wait`. Plain SQL is what Squawk lints directly. Alternatives are listed in §8.
- **Append-only**: never edit or delete a migration once it is on `main`; write a new one.
- **Destructive changes** (`DROP`, `RENAME`, type narrowing, `SET NOT NULL` on existing data) go through expand → backfill → contract, one PR and one deploy per phase. The contract PR needs human approval.
- Every migration starts with `SET lock_timeout = '5s';`. Indexes on existing tables use `CONCURRENTLY` in a migration without a transaction.
- Backfills are named scripts in `scripts/`, batched and resumable. They are not migrations.
- **Production**: the runtime app runs with `disableInit: true` and a role without DDL rights. A one-off migration Cloud Run Job (OVERVIEW §5.4) runs `dbmate up` then `mastra migrate` before traffic shifts. Agents never get production DB credentials (OVERVIEW D6).

## 5. Update management

1. **Commit first (S1).** Commit the current baseline, then use trunk-based development with small Conventional Commit PRs (OVERVIEW §5.4). Without history, none of the update rules below can be enforced or rolled back.
2. **Schema updates**: the expand/contract phases above. Each phase is backward-compatible with the code deployed before it.
3. **Mastra upgrades**:
   - Do them in a dedicated PR.
   - Read the changelog.
   - Run codemods (`npx @mastra/codemod@latest …`) when one is provided.
   - The migration Job runs `mastra migrate`.
   - The gate runs on a fresh Postgres.
4. **Dependency updates**: optionally [Renovate](https://docs.renovatebot.com/) with grouped weekly PRs and pinned versions for alpha-stage tools (oxlint `jsPlugins` plugins). The validate gate is the safety net.
5. **Docs updates**:
   - A structure change updates `CLAUDE.md` in the same PR.
   - A finished plan moves to `completed/` in its final PR.
   - New debt gets a line in `docs/tech-debt.md`.
   - Generated docs are rebuilt in CI.
   - Later: a periodic doc-gardening run (OpenAI pattern) that opens PRs fixing stale docs.

## 6. Enforcement with existing tools (no custom lint)

| Rule                                                                                  | Tool                                                                                                                                                                   | Where                                         |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Safe SQL (locks, destructive DDL)                                                     | [squawk-cli](https://squawkhq.com/) (2.7M/week, 2026-12-07)                                                                                                            | lefthook pre-commit on `db/migrations/**`, CI |
| Migrations apply cleanly, no schema drift                                             | `dbmate up` + `dbmate dump` against a CI Postgres service, then `git diff --exit-code db/schema.sql`                                                                   | CI                                            |
| Migrations append-only                                                                | `git diff --diff-filter=MD --name-only origin/main -- db/migrations` must be empty                                                                                     | CI                                            |
| No data files under `src/`; root Markdown allowlist; plans only in `docs/exec-plans/` | Archgate `*.rules.ts` (existing ADR mechanism)                                                                                                                         | `archgate check`                              |
| Orphaned files and exports                                                            | knip (already in the gate)                                                                                                                                             | validate                                      |
| File and folder naming (no `utils.ts`)                                                | [eslint-plugin-check-file](https://github.com/dukeluo/eslint-plugin-check-file) via oxlint `jsPlugins`. Candidate only: verify compatibility first, as in LINT-PLAN §3 | validate                                      |

New ADRs, authored via `archgate:adr-author` with IDs assigned at authoring time (OVERVIEW already reserves ARCH-002 and ARCH-003):

- **Repository layout**: the §3 rules. Either amend ARCH-001 or add a new ARCH ADR.
- **DATA-001, Database schema and migrations**: the §4 conventions, schema split, and production migration Job.

## 7. Phases

| Phase | Scope                                                                                                                                                                                                                                                                                              | Done when                                                                                     |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 0     | Commit the baseline (coordinate with the other sessions)                                                                                                                                                                                                                                           | `git log` has a baseline commit; `bun run validate` is green on it                            |
| 1     | Move runtime data out of `src/`:<br>• add `.data/` to `.gitignore`<br>• `DUCKDB_PATH` in config and `.env.example`<br>• `new DuckDBStore({ path })` with an absolute path<br>• remove the stale DB files from `src/mastra/public/`<br>• Archgate rule                                              | `mastra dev` writes only to `.data/`; `mastra build` output contains no `.db`/`.duckdb` files |
| 2     | Docs:<br>• create `docs/` and move the plans and OVERVIEW (coordinate with the owning sessions)<br>• slim `CLAUDE.md` to a map<br>• add `docs/tech-debt.md`<br>• root Markdown allowlist rule                                                                                                      | Root Markdown is only `CLAUDE.md` and `README.md`; every link resolves                        |
| 3     | Database:<br>• `db/` folder, `dbmate`, `squawk`<br>• `bun run db:migrate` (`dbmate up && mastra migrate`) and `db:new`<br>• `mastra` schema split<br>• `disableInit` in production<br>• remove the credential default<br>• CI Postgres service with drift and append-only checks<br>• DATA-001 ADR | A sample migration passes Squawk; CI catches an edited migration and schema drift             |
| 4     | Layout ADR and `src/lib/<domain>/index.ts` convention, applied when the first new integration (`linear/`) lands. Evaluate `eslint-plugin-check-file`.                                                                                                                                              | `open-meteo` moves to `src/lib/open-meteo/`; the ADR rules pass                               |

## 8. Open questions

1. **Phase 0**: may I commit the current tree as a baseline? Three sessions are writing to it, so who commits, and when?
2. **Migration tool**:
   - **dbmate**: plain SQL; Squawk lints it as-is. Recommended.
   - **node-pg-migrate**: 1.6M/week; migrations are TS/JS.
   - **drizzle-kit**: 44M/week; generates SQL from a TS schema, which is convenient but makes destructive diffs easy to generate.
3. **Query layer for our own tables**: Kysely (typed SQL builder, 33M/week) or plain `pg`? This deserves its own ADR.
4. May I delete `src/mastra/public/mastra.db*` and `mastra.duckdb`? They hold only local dev data.
5. May I move `OVERVIEW.md` → `docs/ARCHITECTURE.md` and `IMPLEMENTATION.md` → `docs/exec-plans/active/`? Other sessions own them.

## Sources

- [Harness engineering (OpenAI)](https://openai.com/index/harness-engineering) · [ExecPlans cookbook](https://developers.openai.com/cookbook/articles/codex_exec_plans) · [Harness engineering (Martin Fowler)](https://martinfowler.com/articles/harness-engineering.html)
- [Folder structure for vibe coding (zalt.me)](https://zalt.me/guides/vibe-coding/architect/folder-structure) · [Agentic best practices: codebase organization](https://github.com/jerdaw/agentic-best-practices/blob/main/guides/codebase-organization/codebase-organization.md) · [Structuring a TS codebase for agents](https://vadimall.com/posts/structure-codebase-for-ai-coding-agents-typescript) · [Monorepos for agents (swarmz)](https://swarmz.net/blog/how-to-structure-a-monorepo-for-ai-coding-agents) · [Repo setup for coding agents](https://www.keiranflynn.com/writing/repo-setup-for-coding-agents) · [Copilot Academy: prepare your repository](https://copilot-academy.github.io/workshops/copilot-customization/prepare_your_repository)
- [Postgres migrations in TypeScript (Encore)](https://encore.dev/articles/postgres-migrations-typescript) · [Expand and contract (Encore)](https://encore.dev/articles/expand-contract-migrations) · [Zero-downtime migration (Encore)](https://encore.dev/articles/zero-downtime-migration) · [Expand and contract (Prisma)](https://www.prisma.io/dataguide/types/relational/expand-and-contract-pattern) · [Production migrations (Prisma)](https://www.prisma.io/postgres/production-database-migrations)
- [AI agents and DB migrations (Encore)](https://encore.dev/articles/ai-agent-database-migrations) · [Coding agents and migrations (Factory)](https://factory.com/articles/coding-agent-database-migrations) · [Stop your AI agent dropping your database (Prisma)](https://www.prisma.io/blog/stop-your-ai-agent-dropping-your-database) · [AGENTS.md for databases (Prisma)](https://www.prisma.io/blog/agents-md-for-databases) · [Squawk](https://squawkhq.com/) · [Atlas destructive-change policy](https://atlasgo.io/guides/destructive-change-policy) · [Migration patterns benchmark](https://developertoolkit.ai/en/cookbook/database-recipes/migration-patterns)
- Mastra docs (via Context7): `PostgresStore` `disableInit`, `schemaName`, `mastra migrate`; `@mastra/duckdb` `path` default `"mastra.duckdb"` (read from the installed package source)

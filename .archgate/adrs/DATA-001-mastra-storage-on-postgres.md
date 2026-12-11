---
id: DATA-001
title: Mastra Storage on Postgres
domain: data
rules: true
files:
  - "src/**"
  - "package.json"
---

# Mastra Storage on Postgres

## Context

Mastra persists threads, memory, workflow snapshots, and channel state (thread subscriptions, tool-approval state, duplicate-reply protection) through its storage layer. The original scaffold used `LibSQLStore` with a local `file:./mastra.db`, and Turso (`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`) for hosted deployments. That default does not fit the target runtime in `OVERVIEW.md`.

Pain points with the scaffold default:

1. **No persistent disk on Cloud Run**: a LibSQL file inside the container disappears on every new revision and every scale-in. Workflow snapshots and memory get lost mid-task.
2. **Multi-instance dedup**: Mastra Channels needs a store with atomic updates (Postgres or LibSQL server) for reliable duplicate-reply protection once the server runs more than one instance. A local file cannot be shared between instances.
3. **Data outside GCP**: Turso is a third-party service. It adds a vendor, a second set of credentials, and data residency outside the GCP project.
4. **Drift back to the scaffold**: agents copying Mastra examples reintroduce `LibSQLStore` and `TURSO_*` variables, because most upstream examples use them.

Alternatives considered:

- **LibSQL file** (scaffold default): zero setup, but single-node only and lost on Cloud Run restarts.
- **Turso (hosted LibSQL)**: works across instances, but it is outside GCP, adds a vendor, and has no Cloud SQL equivalents for IAM, PITR, or private IP.
- **Firestore or another NoSQL store**: managed in GCP, but no first-party Mastra storage adapter covers every domain, so we would maintain a custom adapter.
- **Postgres via `@mastra/pg`** (chosen): first-party Mastra adapter. It runs as a local Docker container in development and as Cloud SQL in GCP. It supports atomic writes, and `pgvector` for semantic recall.

For sandbox-for-software-factory, the server runs on Cloud Run, and task runners on Cloud Run Jobs never hold database credentials (`OVERVIEW.md` D6, D9). The store must therefore live outside the container and be reachable from the server only. Related: [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md), [Test Strategy for Agent-Driven Development](./GEN-004-test-strategy-for-agent-driven-development.md), [TypeScript Code Harness](./GEN-002-typescript-code-harness.md).

## Decision

The default Mastra storage domain MUST be `PostgresStore` from `@mastra/pg`, constructed in `src/mastra/index.ts` with a connection string read from the `DATABASE_URL` environment variable.

- **Development**: `docker compose up -d` starts `pgvector/pgvector:pg17` from `docker-compose.yml`. When `DATABASE_URL` is unset, `index.ts` falls back to that container's URL.
- **Deployed**: Cloud SQL for PostgreSQL. `DATABASE_URL` comes from Secret Manager.
- LibSQL and Turso (`@mastra/libsql`, `LibSQLStore`, `TURSO_*` variables) MUST NOT be reintroduced.
- Tests MUST stay hermetic and use `new InMemoryStore()` ([GEN-004](./GEN-004-test-strategy-for-agent-driven-development.md)). They never connect to Postgres.

Scope: the default storage domain of the single `Mastra` instance. The local observability domain (DuckDB) and tracing export (Langfuse) are out of scope; `OVERVIEW.md` D12 covers them. Our own application tables (`runs`, `tenants`, `installations`) will share the same database, and their migration policy will get its own ADR once they exist.

## Do's and Don'ts

### Do

- **DO** construct the default store as `new PostgresStore({ id: "mastra-storage", connectionString: databaseUrl })` in `src/mastra/index.ts`.
- **DO** read the connection string as `process.env["DATABASE_URL"]` (bracket access is required by `noPropertyAccessFromIndexSignature`, [GEN-002](./GEN-002-typescript-code-harness.md)).
- **DO** run `docker compose up -d` before `bun run dev`, and keep `.env.example` in sync when connection settings change.
- **DO** keep the `pgvector` image locally, because Cloud SQL supports `pgvector` too and semantic recall depends on it.
- **DO** use `new InMemoryStore()` in every test `Mastra` fixture.

### Don't

- **DON'T** import `@mastra/libsql` or construct `LibSQLStore` anywhere in `src/`.
- **DON'T** add `@mastra/libsql` back to `package.json`.
- **DON'T** read `TURSO_DATABASE_URL` or `TURSO_AUTH_TOKEN`.
- **DON'T** hardcode real credentials in the fallback URL. Only the local Docker default (`postgres:postgres@localhost`) is allowed.
- **DON'T** give Cloud Run Job runners `DATABASE_URL`. Runners talk to the server's `/internal/runs/*` API instead (`OVERVIEW.md` D6).

## Consequences

### Positive

- **Survives restarts**: workflow snapshots and memory persist across Cloud Run revisions and scale-in.
- **Multi-instance ready**: atomic writes satisfy the Channels dedup requirement once the server scales past one instance.
- **One GCP footprint**: Cloud SQL provides IAM, private IP, PITR backups, and billing in the same project.
- **Local parity**: the same engine runs in development and production, so SQL and adapter behavior match.
- **Vector-ready**: `pgvector` supports memory semantic recall without adding a separate vector database.

### Negative

- **Local dependency**: `bun run dev` now requires Docker to be running.
- **Fixed cost**: Cloud SQL bills while idle, unlike a file database.
- **Heavier adapter**: `@mastra/pg` pulls in `pg` and connection pooling, which is more than the LibSQL client.

### Risks

- **Connection exhaustion on Cloud Run as instances scale.** **Mitigation:** pass `pgPoolOptions` with a small `max` per instance, keep `max-instances` low (`OVERVIEW.md` D8), and add PgBouncer or the Cloud SQL connector only if metrics show saturation.
- **A developer runs `bun run dev` without Docker, and the server fails at boot.** **Mitigation:** `CLAUDE.md` documents `docker compose up -d` as a prerequisite, and the boot error names the connection that failed.
- **Mastra schema migrations on upgrade lock tables in production.** **Mitigation:** upgrades of `@mastra/pg` are tested against the `dev` project before promotion, per the deploy flow in `OVERVIEW.md` §5.3.

## Compliance and Enforcement

### Automated enforcement

- `DATA-001-mastra-storage-on-postgres.rules.ts`:
  - `no-libsql-import`: no `@mastra/libsql` import in `src/**/*.ts`.
  - `no-libsql-dependency`: `package.json` lists `@mastra/libsql` in neither `dependencies` nor `devDependencies`.
  - `no-turso-env`: no `TURSO_` environment variable read in `src/**/*.ts`.
  - `postgres-default-store`: `src/mastra/index.ts` imports `PostgresStore` from `@mastra/pg` and reads `DATABASE_URL`.
- `knip` ([GEN-002](./GEN-002-typescript-code-harness.md)) fails when `@mastra/pg` stays installed but unused.

### Manual enforcement

Reviewers MUST verify that new storage-related configuration reads from env (never hardcoded hosts), that no runner code path receives `DATABASE_URL`, and that test fixtures use `InMemoryStore`.

### Exceptions

Exceptions require lead architect approval, documented as a separate ADR.

## References

- [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md)
- [Test Strategy for Agent-Driven Development](./GEN-004-test-strategy-for-agent-driven-development.md)
- [TypeScript Code Harness](./GEN-002-typescript-code-harness.md)
- `OVERVIEW.md`: D6 (runner credentials), D8 (single instance), D9 (Cloud SQL Postgres)
- [Mastra Channels: multi-instance requirements](https://mastra.ai/docs/capabilities/channels/overview)
- [Cloud SQL for PostgreSQL](https://cloud.google.com/sql/docs/postgres) · [pgvector](https://github.com/pgvector/pgvector)

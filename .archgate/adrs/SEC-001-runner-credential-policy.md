---
id: SEC-001
title: Runner Credential Policy
domain: security
rules: true
files:
  - "src/**"
  - "infra/terraform/**"
---

# Runner Credential Policy

## Context

The task runner (`factory-runner`, a Cloud Run Job, [ARCH-002](./ARCH-002-runtime-topology-service-and-job.md)) clones a repository and runs code that a model wrote, plus that repository's own tests and build scripts. Any of it can be hostile: a prompt injection in an issue body, a malicious dependency, or a test script that reads the environment and sends it somewhere. Cloud Run gives us no FQDN egress allowlist without Secure Web Proxy, and code in the container can reach the metadata server and obtain the Job service account's token (`OVERVIEW.md` §3.4, accepted risk).

So the question is not whether generated code can read what the runner holds. It can. The question is what the runner holds.

Pain points without a policy:

1. **One run reads every tenant**: with `DATABASE_URL`, a compromised run reads every thread, memory, and `runs` row in the database.
2. **Platform takeover**: with the Slack bot token, the Linear token, or the GitHub App private key, a compromised run posts as the factory everywhere or mints tokens for every installed repository.
3. **Long-lived blast radius**: a leaked PAT or deploy key stays valid until someone notices.
4. **Creep through convenience**: the shortest path to a feature ("the runner just needs to post one Slack message") is to hand it one more secret.

Alternatives considered:

- **Give the runner DB and platform access** (simplest): pain points 1 and 2 apply directly.
- **Scoped DB user per run**: Postgres row-level security per tenant is feasible but complex, and still exposes Mastra's own tables.
- **Secure Web Proxy egress allowlist / GKE Sandbox**: real network containment, but a fixed cost now; it remains the plan before external tenants (`OVERVIEW.md` §3.4).
- **Runner holds nothing durable; everything goes through the server's `/internal/runs/:id/*` API** (chosen, `OVERVIEW.md` D6).

For sandbox-for-software-factory, the runner is the one component that executes untrusted code. Its credentials define the worst case of every prompt injection. Related: [Runtime Topology: Service and Job](./ARCH-002-runtime-topology-service-and-job.md), [Mastra Storage on Postgres](./DATA-001-mastra-storage-on-postgres.md), [Terraform Infrastructure Layout and Testing](./INFRA-001-terraform-infrastructure-layout-and-testing.md), [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md).

## Decision

The runner MUST hold no platform secrets and no database credentials. It holds exactly:

| Credential                    | Source                        | Lifetime / scope                                                                             |
| ----------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------- |
| `RUN_ID`                      | `runJob` env override         | one execution                                                                                |
| Job service account identity  | metadata server               | `roles/aiplatform.user` only (Vertex AI models, D10)                                         |
| GitHub App installation token | `GET /internal/runs/:id/spec` | 1 h, one repository (D11)                                                                    |
| Langfuse ingestion keys       | `GET /internal/runs/:id/spec` | per execution delivery, see Risks ([OBS-001](./OBS-001-langfuse-tracing-and-eval-policy.md)) |

Everything else (instructions, assembled context, user replies, results, progress) flows through `/internal/runs/:id/{spec,events,inbox,result}`.

**Application side**

- `src/runner.ts` and `src/runner/**` MUST NOT read `DATABASE_URL`, `SLACK_*`, `LINEAR_*`, `GITHUB_APP_*`, or vendor model API keys (`OPENAI_API_KEY` and similar).
- The shared `mastra` instance ([ARCH-001](./ARCH-001-mastra-application-layout-on-bun.md)) MUST use `InMemoryStore` when `CLOUD_RUN_JOB` is set (the platform sets it in every Job execution), so the runner never opens Postgres ([DATA-001](./DATA-001-mastra-storage-on-postgres.md)). Run state the server needs is posted through `/events` and `/result`.
- Commands run through Mastra `LocalSandbox` as an unprivileged user in `/workspace`, with an allowlisted env. The GitHub token is passed only to `git` commands, never exported to the sandbox env.

**Server side**

- `/internal/runs/:id/*` MUST verify a Google-signed OIDC identity token whose audience is the server URL and whose `email` equals `RUNNER_SERVICE_ACCOUNT_EMAIL`, and MUST accept the call only while run `:id` is active. Cloud Run ingress is public for webhooks, so this check is the only gate (see [INFRA-001](./INFRA-001-terraform-infrastructure-layout-and-testing.md)).
- Secrets are minted or read on the server per run and returned only by `/spec`.

**Infrastructure side**

- The `factory-runner` service account MUST receive no role other than `roles/aiplatform.user`.
- The `factory-runner` Job MUST NOT mount the Cloud SQL volume or reference Secret Manager (`secret_key_ref`).

Scope: credentials and data the runner can reach. Egress control and multi-tenant hardening are Phase 6 decisions (`OVERVIEW.md` §3.4, §7 Q3) and will amend this ADR.

## Do's and Don'ts

### Do

- **DO** fetch the GitHub token and Langfuse keys from `/spec` at runner start, never from the Job definition.
- **DO** branch storage on `process.env["CLOUD_RUN_JOB"]` in `src/mastra/index.ts` before `src/runner.ts` lands.
- **DO** verify issuer, audience, `email`, and active `RUN_ID` on every `/internal/runs/:id/*` request.
- **DO** pass the GitHub token to `git` via a credential helper or per-command env, scoped to that command.
- **DO** add a Phase 4 test proving the runner process cannot read `DATABASE_URL`, Slack, or Linear secrets (`OVERVIEW.md` §6 Phase 4).
- **DO** keep `RUNNER_SERVICE_ACCOUNT_EMAIL` in the server's env so verification has an expected identity.

### Don't

- **DON'T** add `DATABASE_URL`, Slack/Linear tokens, the GitHub App private key, or vendor model keys to the Job, its env overrides, or `/spec`.
- **DON'T** grant the runner service account `roles/cloudsql.client`, `roles/secretmanager.secretAccessor`, or any role beyond `roles/aiplatform.user`.
- **DON'T** mount `/cloudsql` or add `secret_key_ref` to `google_cloud_run_v2_job.runner`.
- **DON'T** let the runner post to Slack or Linear directly; relay through `/events` and `/result`.
- **DON'T** accept `/internal/*` calls for a finished, failed, or unknown run.
- **DON'T** export the GitHub token into the sandbox env where generated code can read it.

## Consequences

### Positive

- **Bounded blast radius**: a fully compromised run can reach one repository for one hour, Vertex AI, and its own run's API.
- **No tenant crossover**: the runner cannot read other runs, threads, or memory.
- **Short-lived secrets**: nothing the runner holds outlives the execution by more than an hour.
- **One audited path**: every runner effect goes through the server, which logs and can stop it.
- **Mechanically checked**: the boundary is enforced on both sides — runner code and Terraform — by `archgate check`, so a drift fails the gate instead of waiting for review.

### Negative

- **More server API**: every capability the runner needs becomes an `/internal` endpoint.
- **No local persistence for the runner**: Mastra memory inside the Job is in-memory; resumption relies on the branch and the run history stored by the server.
- **Metadata server exposure remains**: generated code can still obtain the Job service account token (Vertex AI access).

### Risks

- **Langfuse keys in the runner let hostile code read or write traces for the whole Langfuse project.** **Mitigation:** one Langfuse project per environment, keys delivered per execution via `/spec` (rotatable without redeploying the Job), internal repositories only until Phase 6, where relaying spans through `/events` or project-scoped keys replaces this.
- **Vertex AI abuse through the stolen Job token (cost, not data).** **Mitigation:** the minimal role, Job timeout, per-tenant parallelism caps on the server, and budget alerts (`OVERVIEW.md` §4).
- **Grep-level rules miss a secret read through a helper in `src/lib/`.** **Mitigation:** the Phase 4 runtime test asserts the secrets are absent from the runner's environment; reviewers trace new runner imports.

## Compliance and Enforcement

### Automated enforcement

- `SEC-001-runner-credential-policy.rules.ts`:
  - `runner-reads-no-platform-secrets`: `src/runner.ts` and `src/runner/**/*.ts` reference none of `DATABASE_URL`, `SLACK_*`, `LINEAR_*`, `GITHUB_APP_*`, `OPENAI_API_KEY`.
  - `runner-uses-in-memory-store`: once `src/runner.ts` exists, `src/mastra/index.ts` branches on `CLOUD_RUN_JOB`.
  - `runner-sa-minimal-grants`: every IAM member in `infra/terraform/modules/iam/main.tf` that grants to the runner service account uses `roles/aiplatform.user`.
  - `runner-job-no-db-or-secrets`: the `google_cloud_run_v2_job` block in `infra/terraform/modules/run/main.tf` contains neither `cloud_sql_instance` nor `secret_key_ref`.
- `infra/terraform/modules/iam/tests/iam.tftest.hcl` asserts the runner's grants hermetically.

### Manual enforcement

Reviewers MUST verify that new `/spec` fields carry no durable secret, that `/internal` handlers check the run state, and that code imported by `src/runner.ts` reads no platform or DB secret.

### Exceptions

Exceptions require lead architect approval, documented as a separate ADR.

## References

- [Runtime Topology: Service and Job](./ARCH-002-runtime-topology-service-and-job.md)
- [Mastra Storage on Postgres](./DATA-001-mastra-storage-on-postgres.md)
- [Terraform Infrastructure Layout and Testing](./INFRA-001-terraform-infrastructure-layout-and-testing.md)
- [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md)
- [Langfuse Tracing and Eval Policy](./OBS-001-langfuse-tracing-and-eval-policy.md)
- `OVERVIEW.md`: D6, D10, D11, §3.4, §6 Phase 4
- [Cloud Run: authenticating service-to-service](https://cloud.google.com/run/docs/authenticating/service-to-service) · [Cloud Run job container contract (`CLOUD_RUN_JOB`)](https://cloud.google.com/run/docs/container-contract#jobs-env-vars)
- [GitHub App installation access tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)

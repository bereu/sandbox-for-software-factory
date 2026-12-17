---
id: ARCH-002
title: "Runtime Topology: Service and Job"
domain: architecture
rules: true
files:
  - "src/**"
  - "infra/terraform/**"
---

# Runtime Topology: Service and Job

## Context

The factory has two workloads with very different shapes (`OVERVIEW.md` §1, §3.1):

- **Chat path**: Slack/Linear webhooks that must be acknowledged within 5 s, with a first Linear activity within 10 s, and answered within seconds.
- **Task path**: a coding agent that clones a repository, runs generated code and tests, and opens a PR. It runs for minutes to hours.

Pain points without a fixed topology:

1. **Long runs die on scale-in**: a Cloud Run service may reclaim an instance at any time (10 s SIGTERM grace), so a two-hour coding run hosted on the server is killed mid-task.
2. **Generated code next to platform secrets**: running untrusted, agent-written code in the server process gives it the Slack/Linear tokens, the GitHub App key, and `DATABASE_URL`.
3. **Ack-first work silently starves**: with request-based billing, Cloud Run throttles CPU once the HTTP response is sent, so Mastra Channels' background turn (ack first, answer later) stalls.
4. **Cold starts miss the Linear deadline**: a scale-to-zero server pays a cold start on the first webhook and can miss the 10 s first-activity window.
5. **Multi-instance dedup without Redis**: Mastra Channels needs Redis pub/sub and cache to deduplicate across instances; two instances without it reply twice.

Alternatives considered:

- **Everything on the Cloud Run service**: simplest, but pain points 1 and 2 apply directly.
- **GKE Agent Sandbox / Substrate**: sub-second starts and multi-tenant hardening, but a cluster and warm pools cost roughly an order of magnitude more while idle (`OVERVIEW.md` D4). It stays the upgrade path.
- **Daytona / E2B**: managed sandboxes, but data leaves GCP and a vendor is added.
- **Cloud Run service per session**: no long-run guarantee, same as the first option.
- **Cloud Run service for chat + one Cloud Run Job execution per task** (chosen): Jobs run up to 168 h, scale to zero, bill per vCPU-second, and isolate each task in its own gen2 container.

For sandbox-for-software-factory, idle cost must stay near zero (`OVERVIEW.md` §1), and anything the agent writes or runs must not reach the infrastructure. This ADR fixes the shape that every later phase builds on. Related: [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md) (two entrypoints, one instance), [Runner Credential Policy](./SEC-001-runner-credential-policy.md) (what the Job may hold), [Terraform Infrastructure Layout and Testing](./INFRA-001-terraform-infrastructure-layout-and-testing.md) (where these resources are declared), [Mastra Storage on Postgres](./DATA-001-mastra-storage-on-postgres.md).

## Decision

The factory MUST run as exactly two Cloud Run workloads built from one image (`OVERVIEW.md` D3–D8):

- **`factory-server`** (Cloud Run service, entrypoint `mastra start`): webhooks, Mastra Channels, `chatAgent` and its tools, the task dispatcher, the `/internal/runs/:id/*` API, and the only connection to Postgres.
  - **Instance-based billing** (`cpu_idle = false`) so ack-first background turns keep CPU after the response (D7).
  - **`min_instance_count = 1`** so the Linear 10 s deadline never pays a cold start (D7).
  - **`max_instance_count = 1`** until Memorystore Redis is added for Channels' multi-instance dedup (D8). Raising it requires amending this ADR in the same change that adds Redis.
- **`factory-runner`** (Cloud Run Job, entrypoint `bun src/runner.ts`): one execution per task, never shared between tasks or tenants.
  - **Dispatch**: the server writes a `runs` row, then calls `JobsClient.runJob` with a per-execution env override `RUN_ID`. Nothing else is passed through overrides.
  - **`max_retries = 1`**, timeout set per repository class (default 2 h).
  - **The agent loop runs inside the Job** with Mastra `LocalSandbox` (D5), because a Job cannot receive commands from outside.
- **Server ⇄ runner contract**: the runner talks to the server only through `/internal/runs/:id/{spec,events,inbox,result}`, authenticated per [SEC-001](./SEC-001-runner-credential-policy.md). The runner polls `inbox` between agent steps (steering, stop signal). When it must wait for a user answer longer than the configured limit, it pushes a WIP branch, records state through `result`, and exits; the server starts a new execution to resume.

Scope: the process topology, scaling settings, dispatch, and the runner–server contract. It does not cover what credentials the runner holds ([SEC-001](./SEC-001-runner-credential-policy.md)), inbound channels and tools ([ARCH-003](./ARCH-003-channels-and-platform-tools.md)), or tracing ([OBS-001](./OBS-001-langfuse-tracing-and-eval-policy.md)).

## Do's and Don'ts

### Do

- **DO** keep `cpu_idle = false` on `google_cloud_run_v2_service.server` in `infra/terraform/modules/run/main.tf`.
- **DO** keep `server_min_instances` at 1 and `server_max_instances` at 1 until Redis lands.
- **DO** start a task with `JobsClient.runJob` and a `RUN_ID` env override, after the `runs` row is committed.
- **DO** deploy the server and the Job from the **same image digest** (`OVERVIEW.md` §5.3).
- **DO** give the runner everything else (repo, instructions, context, GitHub token) through `GET /internal/runs/:id/spec`.
- **DO** report task failures (including a failed retry) back to the originating thread from the server.

### Don't

- **DON'T** run repository work (clone, build, test, generated code) in the server process.
- **DON'T** reuse one Job execution for two tasks or two tenants.
- **DON'T** raise `server_max_instances` above 1 without Redis and an amendment to this ADR.
- **DON'T** switch the server to request-based billing or `min_instance_count = 0`.
- **DON'T** pass instructions, tokens, or context through `runJob` overrides; overrides carry `RUN_ID` only.
- **DON'T** add a retry layer on top of the Job's `max_retries` ([BE-002](./BE-002-error-handling.md): one retrying layer per call path).

## Consequences

### Positive

- **Near-zero idle cost**: one small service instance plus Cloud SQL; Jobs bill only while running.
- **Long runs survive**: a task is not tied to a server instance's lifetime.
- **Isolation by construction**: generated code runs in a separate container with a separate service account.
- **Responsive chat**: warm instance with CPU after ack meets Linear's deadlines.
- **No drift**: one image, one `mastra` instance, two entrypoints.

### Negative

- **Undocumented start latency**: Cloud Run Job start time is not documented; it is measured in Phase 4.
- **Single server instance**: no horizontal headroom and no zero-downtime overlap beyond Cloud Run's revision rollout until Redis is added.
- **Polling, not push**: the runner learns about user messages only between agent steps.
- **Fixed cost of min 1**: one instance bills continuously.

### Risks

- **The single instance is reclaimed during an ack-first turn and the turn is dropped.** **Mitigation:** the SIGTERM handler flushes and finishes within the 10 s grace; add a Cloud Tasks hop only if dropped-turn metrics show the problem (`OVERVIEW.md` D7).
- **Job start latency makes the task path feel stuck.** **Mitigation:** the server posts "Started, I'll report here" before dispatch; Phase 4 measures latency, and GKE Agent Sandbox remains the upgrade path.
- **A Terraform edit silently flips billing or scaling.** **Mitigation:** this ADR's rules check `cpu_idle`, `server_max_instances`, and `job_max_retries`; `modules/run/tests/run.tftest.hcl` asserts `cpu_idle` and the max instance count against the provider schema.

## Compliance and Enforcement

### Automated enforcement

- `ARCH-002-runtime-topology-service-and-job.rules.ts`:
  - `server-instance-based-billing`: `infra/terraform/modules/run/main.tf` sets `cpu_idle = false`.
  - `server-scaling-defaults`: `infra/terraform/modules/run/variables.tf` keeps `server_min_instances`, `server_max_instances`, and `job_max_retries` at default 1.
  - `server-max-instances-not-raised`: no `infra/terraform/envs/*/main.tf` sets `server_max_instances` above 1.

### Manual enforcement

Reviewers MUST verify that no repository work is added to server code paths, that `runJob` calls pass only `RUN_ID`, and that the deploy workflow updates both workloads to the same digest.

### Exceptions

Exceptions require lead architect approval, documented as a separate ADR.

## References

- [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md)
- [Channels and Platform Tools](./ARCH-003-channels-and-platform-tools.md)
- [Runner Credential Policy](./SEC-001-runner-credential-policy.md)
- [Terraform Infrastructure Layout and Testing](./INFRA-001-terraform-infrastructure-layout-and-testing.md)
- [Error Handling](./BE-002-error-handling.md)
- `OVERVIEW.md`: §3, §3.1, D3–D8
- [Cloud Run jobs](https://docs.cloud.google.com/run/docs/create-jobs) · [Cloud Run billing settings](https://docs.cloud.google.com/run/docs/configuring/billing-settings)
- [Mastra Channels overview](https://mastra.ai/docs/capabilities/channels/overview) · [Mastra workspace sandbox](https://mastra.ai/docs/workspace/sandbox)

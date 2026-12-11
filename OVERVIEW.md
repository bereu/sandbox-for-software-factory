# OVERVIEW: Software Factory on GCP

Status: proposal, revision 2 (2026-12-11). Binding decisions get promoted to ADRs in `.archgate/adrs/` (see §6).

Revision 2 changes: GKE Agent Sandbox was too expensive, so the design now uses **Cloud Run service + Cloud Run Jobs**. Two-way **chat with tools across platforms** is a first-class path. **Langfuse** handles tracing and evals.

## 1. Product

1. A user talks to the system in **Slack** (`@factory …`) or **Linear** (mention or delegate an issue).
2. The system **chats back on the same platform**. It is not a one-way trigger: it answers questions and acts on other platforms. Examples:
   - In Slack: "what's the status of ENG-123?" → it reads Linear and answers in the thread.
   - In Slack: "open a ticket for this bug" → it creates a Linear issue and replies with the link.
   - In Linear: "what did the team decide in Slack about this?" → it reads the linked Slack thread and answers in the agent session.
3. For repository work (investigate, code, test), the system runs an **agent in a sandbox** and keeps chatting with progress, questions, and answers.
4. The system **returns the result** to each platform: PR link and summary in Slack; `response` activity plus `externalUrls` in Linear.

Constraints that drive the design:

- **Fast acknowledgement**: Linear needs an ack within 5 s and a first activity within 10 s.
- **Chat in seconds, coding for minutes to hours**: the two paths have very different durations.
- **Isolate generated code**: anything the agent writes or runs must not reach our infrastructure.
- **Low fixed cost**: the infrastructure should cost almost nothing while idle.

## 2. Research summary

Production background coding agents (Ramp Inspect, LangChain Open SWE, Cursor Cloud Agents) converge on the same pattern:

- Entry points live where people already work: Slack, Linear, GitHub.
- The system **acks first, runs in the background**, and streams progress back to the thread.
- Each task gets an **isolated sandbox**.
- The agent **verifies its own work** (tests, lint, build) before opening a PR.
- Task context (issue body, thread history) is assembled before the run starts.
- Messages that arrive mid-run are queued into the running session.

Libraries and services, checked against current docs and npm:

| Need                      | Choice                                                                                         | Facts that matter                                                                                                                                                                                                                                                                                     |
| ------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Platform I/O              | **Mastra Channels** + Chat SDK adapters `@chat-adapter/slack`, `@chat-adapter/linear` (4.47.0) | Route `/api/agents/<id>/channels/<platform>/webhook`. Ack-first, signature verification, streaming replies, approval cards. The Linear adapter supports agent sessions. Running more than one instance requires Redis pub/sub/cache.                                                                  |
| Platform actions as tools | `@linear/sdk` (104.x), `@slack/web-api` (8.x), `@octokit/app` (16.x)                           | Typed clients, wrapped as Mastra tools with Zod schemas (BE-001).                                                                                                                                                                                                                                     |
| Long-running execution    | **Cloud Run Jobs**                                                                             | Task timeout up to **168 h**; 0–10 retries; per-execution overrides; always the gen2 environment; scale to zero, pay per vCPU-second. Start latency is not documented, so we measure it in Phase 3.                                                                                                   |
| Web/API host              | **Cloud Run service**, instance-based billing                                                  | With request-based billing the CPU is throttled after the response, which breaks ack-first background work. With instance-based billing the CPU stays allocated, but instances can still be reclaimed; on SIGTERM we get 10 s of grace.                                                               |
| Tracing and evals         | **Langfuse** via `@mastra/langfuse` (1.7.x, Langfuse v5 SDK)                                   | `LangfuseExporter` plugs into Mastra `Observability`. Short-lived processes must call `await mastra.observability.flush()`. Mastra does not push scores, so evaluators are configured in Langfuse (filter by `agentId` and other metadata). Prompt linking is available through `withLangfusePrompt`. |
| Linear agent protocol     | Linear Agent API                                                                               | `AgentSessionEvent` `created`/`prompted` events and a stop signal. Activities: `thought`, `action`, `elicitation`, `response`, `error`. Read conversation state from activities, not from editable comments.                                                                                          |

## 3. Architecture

```
 Slack ─┐  webhooks (signed)
 Linear ┼──────────────► Cloud Run service: factory-server   (instance-based billing, min 1)
 GitHub ┘                 ├─ Mastra Channels: Slack / Linear adapters   (ack, stream, approvals)
                          ├─ chatAgent  + tools: linear_*, slack_*, github_* (read/write)
                          ├─ task dispatcher ──runJob(overrides: RUN_ID)──┐
                          ├─ /internal/runs/:id/{spec,events,inbox,result} ◄──┐ OIDC-authenticated
                          └─ Postgres (Cloud SQL): memory, threads, runs      │
                                                                              │
                          Cloud Run Job: factory-runner  (one execution per task, same image)
                           ├─ codingAgent (Mastra) — model via Vertex AI
                           ├─ LocalSandbox: unprivileged user, clean env, /workspace
                           ├─ git clone/push with per-run GitHub App token
                           └─ posts events, polls inbox, posts result ─────────┘

 Both → Langfuse (traces, scores, datasets) · Cloud Logging (app logs)
 Managed: Cloud SQL Postgres · Secret Manager · Artifact Registry · Vertex AI
```

### 3.1 Two paths

**Chat path (seconds, Cloud Run service)**

1. A webhook arrives and the adapter verifies its signature. Mastra acks immediately.
2. Linear receives a `thought` activity within 10 s.
3. `chatAgent` answers with its tools:
   - Linear: search, get, create, update, comment.
   - Slack: read the thread or channel history, post in a thread.
   - GitHub: PR, CI status, code search.
4. The reply streams back to the same thread.
5. Write actions that affect other people use Mastra `requireApproval`, which renders an approval card. Examples: creating issues, posting to another channel, changing issue state.
6. Conversation memory lives in Postgres, keyed by the platform thread. A follow-up in the same thread keeps its context.

**Task path (minutes to hours, Cloud Run Job)**

1. `chatAgent` decides that the request needs repository work and calls the `startCodingTask` tool.
2. The server writes a `runs` row (tenant, thread, repo, instructions, assembled context). It then calls `JobsClient.runJob` with an env override `RUN_ID`. The thread gets "Started, I'll report here."
3. The runner starts and fetches its spec from `/internal/runs/:id/spec`, including a GitHub App installation token scoped to one repo with a 1 h lifetime.
4. The runner clones into `/workspace` and runs `codingAgent`: plan → code → verify (repo tests, lint, build) → push branch → open PR.
5. Progress events go to `/events`. The server relays them as Linear `action`/`thought` activities and Slack thread updates.
6. Between agent steps the runner polls `/inbox` for user messages (steering, stop signal).
7. If the agent needs to ask the user something, the server posts an elicitation or approval card. The runner waits up to N minutes. If no answer comes, it pushes a WIP branch, records the state, and exits.
8. When the user replies, the server starts a new execution that resumes from the branch and the run history.
9. The runner posts to `/result`. The server posts the PR link and summary to every linked platform: the Slack thread, plus the Linear session with `externalUrls`.
10. The runner calls `mastra.observability.flush()`, then exits. Cloud Run retries a failed task with `max-retries=1`, and the server reports failures in the thread.

### 3.2 Key decisions and reasons

| #   | Decision                                                                                | Reason                                                                                                                                                                                                                                                            | Rejected alternative (why)                                                                                                                                                                                                                              |
| --- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | **Mastra** for agents, workflows, channels, memory                                      | Our stack (ARCH-001). Channels, tools, memory, and Langfuse export come built in, so we write little glue.                                                                                                                                                        | LangGraph/Open SWE (Python, a second stack)                                                                                                                                                                                                             |
| D2  | **Chat SDK adapters via Mastra Channels** for inbound chat; typed SDK tools for actions | Adapters handle signatures, ack-first, streaming, and approvals. Tools give the agent read/write reach into every platform, which makes the chat two-way and cross-platform.                                                                                      | **Mastra Connect** (beta; tool surface not under our control). **Linear/Slack hosted MCP servers** (per-user OAuth, an extra network hop, harder to test). Revisit MCP when per-user permissions are needed.                                            |
| D3  | **Split chat (service) from tasks (Job)**                                               | Chat is short and must stay responsive. Coding is long and runs untrusted code. Jobs give 168 h of runtime, scale to zero, and isolate each task in its own container.                                                                                            | Running everything on the service: long runs die on scale-in, and generated code would run next to the platform secrets.                                                                                                                                |
| D4  | **Cloud Run Jobs as the sandbox** (one execution per task)                              | Fully managed, no idle cost, per-execution container isolation (gen2 microVM). We already deploy there. Roughly an order of magnitude less fixed cost than a GKE cluster with warm pools.                                                                         | **GKE Agent Sandbox/Substrate**: too expensive for now, but stays the upgrade path when we need multi-tenant hardening or sub-second starts. **Daytona/E2B**: data leaves GCP, adds a vendor. **Cloud Run service per session**: no long-run guarantee. |
| D5  | **Agent loop runs inside the Job**, using Mastra `LocalSandbox` for commands            | A Job cannot take commands from outside, so the loop must live inside it. The same `src/mastra` code runs in both entrypoints.                                                                                                                                    | Server-side loop executing commands remotely (needs an always-on sandbox API, which is GKE again)                                                                                                                                                       |
| D6  | **The runner holds no platform secrets and no DB credentials**                          | Everything goes through `/internal/runs/:id/*`, authenticated with the Job service account's OIDC token. Slack/Linear tokens and the DB stay on the server. The runner gets only a 1 h single-repo GitHub token. This limits what prompt-injected code can steal. | Giving the runner DB or Slack access (one compromised run could read every tenant's data)                                                                                                                                                               |
| D7  | **Server on Cloud Run, instance-based billing, min instances 1**                        | Mastra's ack-first background turns need CPU after the response. One warm instance avoids cold starts on the 10 s Linear deadline.                                                                                                                                | Request-based billing (CPU throttled after the ack). Cloud Tasks hop (extra moving part; add only if dropped turns show up in metrics).                                                                                                                 |
| D8  | **Single server instance (max 1) until load requires more**, then add Memorystore Redis | Mastra Channels needs Redis pub/sub and cache only for multi-instance dedup. One Node instance handles chat I/O easily. This saves a fixed Redis cost.                                                                                                            | Redis from day one (cost before need)                                                                                                                                                                                                                   |
| D9  | **Cloud SQL Postgres** (`@mastra/pg`), smallest tier                                    | Managed in GCP, atomic writes for channel dedup, holds memory and `runs`. Backups included.                                                                                                                                                                       | Turso (outside GCP). LibSQL file (Cloud Run has no persistent disk).                                                                                                                                                                                    |
| D10 | **Vertex AI** models through the Mastra model router                                    | Service-account auth with no API keys, GCP billing. Changing provider is a config change.                                                                                                                                                                         | Direct vendor keys (secret sprawl)                                                                                                                                                                                                                      |
| D11 | **GitHub App** installation tokens per run                                              | Least privilege, 1 h lifetime, bot-attributed commits                                                                                                                                                                                                             | PATs or deploy keys                                                                                                                                                                                                                                     |
| D12 | **Langfuse Cloud** for tracing, scores, datasets, evals                                 | Native Mastra exporter. Langfuse is LLM-specific: trace tree, token cost, sessions per thread, LLM-as-judge evaluators, datasets and experiments. No infrastructure to run.                                                                                       | **Self-hosted Langfuse** on GCP needs ClickHouse + Redis + Postgres + GCS, which is more fixed cost; move there only if data residency requires it. **Cloud Trace**: no LLM-level views or evals. **Mastra scorers alone**: no UI or dataset workflow.  |
| D13 | **Prompts stay in git** (not Langfuse prompt management) for now                        | Prompts are reviewed, tested, and gated like code, and deploys stay reproducible. Traces still record the prompt version via the commit `release`.                                                                                                                | Langfuse prompt management (prompts change outside review); revisit when non-engineers tune prompts                                                                                                                                                     |

### 3.3 Langfuse: tracing and eval design

- **Tracing**: `LangfuseExporter` sits in both entrypoints. `environment` is `dev`/`stg`/`prod` and `release` is the commit SHA. One Langfuse **session per platform thread**, so the chat turns and the job run of a task appear together. User and tenant IDs go in metadata. The `SensitiveDataFilter` span processor stays on.
- **Online evals**:
  - **LLM-as-judge evaluators** in Langfuse, filtered on `agentId` and covering answer correctness for chat and plan quality for tasks.
  - **User feedback scores**, written by the server through `@langfuse/client`. Sources: a Slack reaction or button on the final message, and Linear session feedback.
  - **Outcome scores** from GitHub webhooks: PR merged, CI passed, review rounds.
- **Offline evals**: a Langfuse **dataset** of real requests, curated from traces, with expected outcomes. A CI job (`bun run eval`) runs experiments against it on prompt or model changes and fails if scores regress past a threshold.
- **Flushing**: the runner always flushes before exit. The server flushes in its SIGTERM handler, within the 10 s grace period.

### 3.4 Security model (Cloud Run variant)

- **Runner commands**:
  - Run as an unprivileged user with an allowlisted env. The GitHub token is passed only to git commands.
  - Resource limits come from the Job (CPU, memory, timeout).
  - Job service account: `roles/aiplatform.user` and invoker on the server's internal routes, nothing else.
- **Accepted risk**: Cloud Run gives us no FQDN egress allowlist without Secure Web Proxy (paid), and generated code can reach the metadata server and obtain the Job service account's token. Mitigations:
  - The minimal service account above.
  - Server routes verify `RUN_ID` and accept calls only while that run is active.
  - Single-tenant / internal repos first.
  - Revisit (Secure Web Proxy or GKE Sandbox) before onboarding external tenants.
- **Server**: webhook signatures are verified by the adapters. Secrets live in Secret Manager. `/internal/*` requires OIDC from the runner's service account. Mastra Studio is not exposed publicly (local dev only, or behind IAP).
- **Tenancy (SaaS, Phase 6)**: tenant = Slack workspace or Linear org install. OAuth tokens are encrypted with Cloud KMS, and every row and run carries `tenantId`. One Job execution never serves two tenants.

## 4. Infrastructure

| Concern       | GCP service                                                                              | Notes                                                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| API/chat      | Cloud Run service `factory-server`                                                       | Instance-based billing, min 1, max 1 (D8), Cloud SQL connection, Secret Manager env                                                |
| Tasks         | Cloud Run Job `factory-runner`                                                           | Same image, different command; timeout set per repo class (e.g. 2 h); `max-retries=1`; parallelism capped per tenant by the server |
| Database      | Cloud SQL for PostgreSQL                                                                 | Smallest shared-core tier in dev; HA only in prod                                                                                  |
| Images        | Artifact Registry                                                                        | One image `factory`, two entrypoints (server, runner)                                                                              |
| Secrets       | Secret Manager (+ Cloud KMS in Phase 6)                                                  | Slack/Linear signing secrets and tokens, GitHub App key, Langfuse keys                                                             |
| Models        | Vertex AI                                                                                | Service-account auth                                                                                                               |
| Observability | Langfuse Cloud (LLM traces/evals), Cloud Logging + Monitoring (app logs, uptime, alerts) |                                                                                                                                    |
| Environments  | One GCP project per env: `factory-dev`, `factory-prod` (add `stg` when needed)           | Isolates IAM, quota, and billing                                                                                                   |

Idle cost is one small Cloud Run instance plus the smallest Cloud SQL instance. Jobs, Vertex, and Langfuse usage scale with work.

## 5. How we manage the code

### 5.1 Repository layout (single repo, trunk-based)

```
src/
  mastra/              # primitives only (ARCH-001): agents/ tools/ workflows/ scorers/ index.ts
  lib/                 # framework-agnostic, no @mastra/* (ARCH-001)
    linear/ slack/ github/ runs/ cloud-run/ langfuse/ config/
  runner.ts            # Job entrypoint (needs ARCH-001 amendment, see §6)
evals/                 # Langfuse dataset experiments (bun run eval)
Dockerfile             # one image; server = mastra start, runner = bun src/runner.ts
infra/terraform/       # modules/{run,sql,iam,registry,secrets} + envs/{dev,prod}
.github/workflows/     # ci.yml, deploy.yml
.archgate/adrs/
```

Reasons:

- One repo, one image, two entrypoints: the server and the runner share agents, tools, and schemas, so they cannot drift apart.
- `src/lib` keeps integrations unit-testable (ARCH-001).

### 5.2 Infrastructure as Code

- **Terraform** for every GCP resource: service, Job, SQL, IAM, secrets, registry. Each env has its own GCS state bucket.
- No manual console changes. CI runs `terraform plan` on PRs that touch `infra/`.

Reasons: Terraform has the widest GCP coverage. With Cloud Run there are no Kubernetes manifests, so a second tool is not needed.

### 5.3 CI/CD

| Stage       | Trigger                                   | Steps                                                                                                                               |
| ----------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| PR          | pull request                              | `bun run validate`; `terraform fmt/validate/plan` for `infra/`; Docker build; `bun run eval` when prompts, agents, or models change |
| Deploy dev  | merge to `main`                           | Build the image (tag = SHA), push to Artifact Registry, update the server revision and the Job to the **same digest**               |
| Deploy prod | GitHub Environment with required reviewer | Promote the same digest; rollback = shift traffic to the previous Cloud Run revision and repoint the Job                            |

- GitHub Actions authenticates to GCP with **Workload Identity Federation**, so no service-account keys are stored.

Reasons:

- Building once and promoting the digest makes deploys reproducible.
- GitHub Environments give approvals without running Cloud Deploy, which removes one moving part for two targets.
- The same validate gate applies to code from humans and from the factory.

### 5.4 Working rules

- Trunk-based, short-lived branches, squash merge, Conventional Commits.
- Every architectural decision becomes an ADR with a `*.rules.ts` check where possible.
- Our own tables (`runs`, `tenants`, `installations`) use versioned SQL migrations, run as a one-off Cloud Run Job before each deploy. `@mastra/pg` manages its own tables.
- Configuration comes from env vars, validated by Zod in `src/lib/config/`. The app fails fast at boot if anything is invalid.

## 6. Implementation plan

Each phase ends with `bun run validate` green and its demo working.

| Phase                  | Scope                                                                                                                                                     | Done when                                                                                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0 Harness              | Finish `PLAN.md` / `IMPLEMENTATION.md`                                                                                                                    | `bun run validate` green in CI                                                                                                                                           |
| 1 Chat MVP (local)     | Replace the weather example with `chatAgent`; Slack channel; Postgres (`@mastra/pg`, docker compose); Zod config; Langfuse exporter                       | `@factory` in Slack (via a tunnel) answers in the thread; the trace appears in Langfuse                                                                                  |
| 2 Cross-platform tools | `src/lib/linear`, `src/lib/slack`, `src/lib/github` plus Mastra tools; approval on write tools; Linear channel adapter                                    | From Slack: "status of ENG-123?" is answered and "create ticket" creates one after approval. From Linear: a question is answered in the agent session within 10 s        |
| 3 GCP deploy           | Terraform: projects, Cloud Run service, Cloud SQL, Secret Manager, Artifact Registry, WIF; deploy workflow                                                | The Phase 2 demos work on `dev`; deploys are reproducible from `main`                                                                                                    |
| 4 Runner               | `runner.ts`; `runs` table + `/internal/runs/*`; `JobsClient.runJob` dispatch; GitHub App tokens; events relayed to the thread; inbox polling; stop signal | A Slack request ends in a PR with passing checks and progress in the thread. Job start latency is measured. The runner cannot read DB/Slack secrets (verified by a test) |
| 5 Evals                | Langfuse sessions, feedback and outcome scores, LLM-as-judge evaluators, first dataset + `bun run eval` in CI                                             | A score dashboard exists; a regressed prompt fails CI                                                                                                                    |
| 6 SaaS hardening       | OAuth installs, tenants + KMS, per-tenant quotas, Redis + max>1 instances, egress control decision, alerts                                                | Two tenants are isolated (tested); `prod` is live                                                                                                                        |

ADRs to author as phases land:

- **ARCH-001 amendment**: allow the `src/runner.ts` entrypoint. It imports the same `mastra` instance; no second instance.
- **ARCH-002**: runtime topology, service + Job split (D3–D8).
- **ARCH-003**: channels and platform tools (D2).
- **SEC-001**: runner credential policy (D6, §3.4). Rule: `src/runner.ts` and the code it imports must not read platform/DB secrets.
- **OBS-001**: Langfuse tracing and eval policy (D12, D13, §3.3).
- **INFRA-001**: Terraform + GitHub Actions deploy (§5).

## 7. Open questions

1. Model default: Gemini on Vertex, Claude on Vertex, or both by path (fast model for chat, stronger model for coding)?
2. Langfuse Cloud region: is data residency required? If so, self-host Langfuse on GCP and accept the fixed cost.
3. Is the factory internal-only first? The accepted egress risk in §3.4 depends on it.
4. Identity mapping: should the agent act with the app's permissions, or respect each user's Linear/Slack visibility (per-user OAuth)?
5. What is the expected concurrency of task runs? It sets per-tenant caps and Job quotas.

## Sources

- Linear: [Agent interaction](https://linear.app/developers/agent-interaction) · [Agent best practices](https://linear.app/developers/agent-best-practices) · [Agent signals](https://linear.app/developers/agent-signals)
- Mastra: [Channels overview](https://mastra.ai/docs/capabilities/channels/overview) · [Slack channel](https://mastra.ai/docs/capabilities/channels/slack) · [Workspace sandbox](https://mastra.ai/docs/workspace/sandbox) · [Langfuse exporter](https://mastra.ai/docs/observability/tracing/exporters/langfuse)
- GCP: [Cloud Run jobs](https://docs.cloud.google.com/run/docs/create-jobs) · [Cloud Run billing settings](https://docs.cloud.google.com/run/docs/configuring/billing-settings) · [Agent workloads on GKE (future upgrade path)](https://docs.cloud.google.com/kubernetes-engine/docs/concepts/machine-learning/agent-workloads)
- Prior art: [Ramp Inspect](https://engineering.ramp.com/post/why-we-built-our-background-agent) · [Open SWE](https://www.langchain.com/blog/open-swe-an-open-source-framework-for-internal-coding-agents) · [Cursor Cloud Agents](https://cursor.com/docs/cloud-agent) · [Upstash: background agent infra layers](https://upstash.com/blog/how-background-coding-agents-keep-working)
- npm (checked 2026-12-11): `@chat-adapter/slack@4.47.0`, `@chat-adapter/linear@4.47.0`, `@mastra/pg@1.40.1`, `@mastra/langfuse@1.7.5`, `@langfuse/client@6.2.0`, `@linear/sdk@104.2.0`, `@slack/web-api@8.7.0`, `@octokit/app@16.1.5`, `@google-cloud/run@4.4.0`

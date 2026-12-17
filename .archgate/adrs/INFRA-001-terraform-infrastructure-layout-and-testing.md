---
id: INFRA-001
title: Terraform Infrastructure Layout and Testing
domain: infra
rules: true
files:
  - "infra/terraform/**"
---

# Terraform Infrastructure Layout and Testing

## Context

`OVERVIEW.md` §4–§5.2 describes the GCP resources the software factory runs on: a Cloud Run service, a Cloud Run Job, Cloud SQL, Artifact Registry, Secret Manager, and the IAM/Workload Identity Federation wiring between them, across a `dev` and a `prod` project. Without a fixed layout and a way to test it, infrastructure code accumulates the same problems application code would without ARCH-001 and GEN-004:

1. **No single source of truth for the state backend**: without a documented bootstrap step, whoever runs `terraform apply` first either hardcodes a bucket name or lets Terraform default to local state, which cannot be shared and is easy to lose.
2. **Untested until `apply`**: a Terraform typo or a wrong IAM role normally surfaces only against a real GCP project, often in `prod`, after the plan already looked plausible.
3. **Silent security regressions**: a one-line copy-paste (`cloudsql.client` granted to the wrong service account) is easy to miss in review and, unlike application code, is not caught by `tsc`, oxlint, or `bun test`.
4. **Drift between the running image and Terraform's idea of it**: once a deploy pipeline starts pushing new image digests directly, a routine `terraform apply` must not silently roll a production revision back to whatever image Terraform last saw.

Alternatives considered:

- **A single flat `main.tf`**: fine at the size of `OVERVIEW.md` Phase 3, but every environment duplicates the same resources with copy-pasted differences, which is exactly how #3 above happens in practice.
- **Terratest (Go)**: the most capable option for testing infrastructure that must be proven against a real `apply`, but it adds a second language and toolchain to a project whose stated harness is Bun plus the Oxc tools (`PLAN.md`), and spins up and tears down real cloud resources per test run.
- **No automated infrastructure tests, code review only**: review catches what a reviewer happens to check; it does not reliably catch the class of mistake in #3, and gives no fast feedback loop while writing the configuration.
- **Terraform's native test framework (`terraform test`) with `mock_provider`** (chosen): ships with the `terraform` binary already required to run this code at all, asserts against a `plan`/`apply` of the real resource schema (so a renamed or removed argument fails the test, not just a hand-written assumption about the API), and needs no GCP credentials, project, or network access to run — the same hermetic bar GEN-004 sets for application tests.

For sandbox-for-software-factory, the project is governed by Archgate (`CLAUDE.md`), and `*.rules.ts` files already check structural facts about `src/**` (ARCH-001) and `package.json` (DATA-001); the same mechanism can check structural facts about `infra/terraform/**`, which is why this ADR exists as a distinct, automatically-enforced ADR rather than a convention described only in `infra/terraform/README.md`. Related: [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md) (the only other project ADR combining a file layout with a testing convention), [Test Strategy for Agent-Driven Development](./GEN-004-test-strategy-for-agent-driven-development.md) (the hermetic-test philosophy this ADR applies to infrastructure code), and `OVERVIEW.md` (the architecture these resources implement).

## Decision

Terraform code under `infra/terraform/` MUST follow a three-layer layout, and every module and environment MUST carry its own hermetic test suite.

Layout:

- `bootstrap/` — run once per environment, by hand, with local state. Its only job is to create that environment's GCS Terraform-state bucket (and anything else needed before a remote backend can exist). It MUST NOT define application infrastructure.
- `modules/<concern>/` — one concern per module (`registry`, `sql`, `secrets`, `iam`, `run` today). A module MUST declare its own `versions.tf` (`required_version` and the `google` provider version, plus any other provider it uses, e.g. `random`) and MUST NOT configure a `backend` or a `provider` block — those belong to the caller.
- `envs/<name>/` — one root configuration per environment (`dev`, `prod` today), composing the modules via `module` blocks. An env root owns the `provider "google"` block, the `backend "gcs" {}` block (left empty; configured per-run via a gitignored `backend.hcl`, see `backend.hcl.example`), and any `google_project_service` resources the modules need enabled.

Every `modules/*/` directory MUST contain a `tests/*.tftest.hcl` suite using `mock_provider` for every provider the module uses. Tests run as `terraform init -backend=false && terraform validate && terraform test`, with no real GCP project, credentials, or network call — the same hermetic bar [GEN-004](./GEN-004-test-strategy-for-agent-driven-development.md) sets for `bun test`. At least one env root (currently `envs/dev`) MUST also carry a composition test that exercises how its modules are wired together, not just that each module is independently correct.

Scope: the layout, provider/version pinning, and test convention for Terraform code. It does not cover:

- The GitHub Actions deploy workflow that will build and push the image Terraform's `image` variable defaults to a placeholder for — planned as the remaining half of `OVERVIEW.md`'s original "INFRA-001" item, to be folded into this ADR (or split out) once that workflow exists.
- The runner's credential boundary, on both the application side (`src/runner.ts` must not read platform/DB secrets) and the Terraform side (the `factory-runner` service account's grants, the Job's lack of a Cloud SQL volume) — owned by [SEC-001](./SEC-001-runner-credential-policy.md), whose rules check `modules/iam/main.tf` and `modules/run/main.tf`. `modules/iam/tests/iam.tftest.hcl` remains the hermetic test for the same facts.
- Whether `terraform apply` may run unattended from CI. No CI job in this repository runs `apply`; `OVERVIEW.md` §5.3 describes a human-triggered promotion flow, which remains the only sanctioned way to apply this code until a separate ADR says otherwise.

## Do's and Don'ts

### Do

- **DO** give every `modules/*/` and `envs/*/` directory its own `versions.tf` pinning `required_version` and `required_providers.google.version`.
- **DO** add a `tests/*.tftest.hcl` for every module, using `mock_provider "<provider>" {}` for each provider it uses.
- **DO** use `command = apply` (not the default-looking `plan`) in any `run` block whose assertion depends on a computed attribute — `random_password.result`, a `connection_name`, a `for_each` map keyed by a resource's own id, or anything derived from one of those. Under `mock_provider`, these stay `(known after apply)` at `plan` time even though nothing real is being created; `apply` against the mock is still hermetic.
- **DO** add a file-level `override_resource { target = ...; values = {...} }` when a computed attribute from one resource is consumed by a format-validated argument on another (for example, any `google_service_account.*.name`/`.email` feeding a `google_*_iam_member.service_account_id` or `member`), so the mock's independently-generated fake value doesn't fail that argument's validation.
- **DO** expose a `local` + `output` in an env root when a composition test needs to assert a fact about how that root wired its modules together (e.g. which secret a given env var resolves to); a test assertion cannot reach `module.x.<resource>.<attr>` for a child module's internal resources, only its declared outputs.
- **DO** pair any `google_cloud_run_v2_service` or `google_cloud_run_v2_job` resource that takes a build-pipeline-managed `image` with `lifecycle { ignore_changes = [... image ...] }`.
- **DO** run `terraform fmt -recursive -check` and `terraform validate` per directory before `terraform test`; `.github/workflows/ci.yml`'s `terraform` job does this on every push and PR.

### Don't

- **DON'T** put a `backend` or `provider` block inside `modules/*/`; both are the env root's responsibility, so a module stays reusable across environments.
- **DON'T** hardcode a real project ID, bucket name, or other environment-specific value inside tracked Terraform code — those live in `terraform.tfvars`/`backend.hcl` (gitignored; commit only the `*.example` files).
- **DON'T** index into a Terraform `set` attribute (e.g. `cloud_sql_instance.instances`) with `[0]` in a test assertion; use `contains(...)`.
- **DON'T** run `terraform apply` from CI, or from an agent, against a real project without the user explicitly asking for that specific apply.
- **DON'T** let a module depend on another module's internal resources; pass data between them only through variables and outputs, composed in an env root.

## Implementation Pattern

### Good: a module test with the two apply-mode gotchas handled

```hcl
# modules/sql/tests/sql.tftest.hcl (abridged)
mock_provider "google" {}
mock_provider "random" {}

variables {
  project_id = "test-project"
  region     = "us-central1"
}

run "database_url_targets_the_unix_socket_cloud_run_mounts" {
  # Composed from computed attributes (random_password, connection_name), which
  # stay unknown under `plan` even with a mock provider; `apply` here still only
  # touches the mock, never a real API.
  command = apply

  assert {
    condition     = can(regex("\\?host=/cloudsql/", output.database_url))
    error_message = "database_url must use the ?host=/cloudsql/<connection_name> form the Cloud Run volume mount expects."
  }
}
```

```hcl
# envs/dev/tests/dev.tftest.hcl (abridged) — override_resource for a chained,
# format-validated computed attribute
mock_provider "google" {}

override_resource {
  target = module.iam.google_service_account.server
  values = {
    email = "factory-server@test-project.iam.gserviceaccount.com"
    name  = "projects/test-project/serviceAccounts/factory-server@test-project.iam.gserviceaccount.com"
  }
}
```

### Bad: asserting into a child module's internals

```hcl
run "wrong" {
  command = apply
  assert {
    # Fails: "module.run is object with 3 attributes" — only module.run's
    # declared outputs (service_url, service_name, job_name) are reachable here.
    condition = module.run.google_cloud_run_v2_service.server.template[0].containers[0].image != ""
    error_message = "..."
  }
}
```

Expose the fact through an output instead (`envs/dev/outputs.tf`'s `server_secret_env`, backed by a `local` also passed into the `module "run"` call, is the pattern used throughout this codebase).

## Consequences

### Positive

- **Fast, free feedback**: `terraform test` runs in seconds with no GCP project, so a wrong IAM role or a typo'd variable reference is caught before anyone runs `terraform plan` against real infrastructure.
- **Schema-accurate tests**: because `mock_provider` still uses the real provider's resource schema, a test fails if a referenced argument is renamed or removed upstream — unlike a hand-written assumption about the API.
- **Reusable modules**: no module depends on a particular backend or provider configuration, so the same `modules/sql` works unmodified in `dev` and `prod`.
- **One toolchain**: no Go, Terratest, or second test runner — `terraform test` ships with the `terraform` binary this code already requires.
- **A living API-compatibility check**: these tests exercise the actual `hashicorp/google` provider schema. Bumping the pinned provider version and re-running `terraform test` surfaces breaking argument changes immediately, before an `apply`.

### Negative

- **Mock realism gaps**: `mock_provider` generates each computed attribute independently, so cross-attribute consistency (a service account's `.name` actually derived from its `.email`) does not hold under the mock the way it would against the real API; `override_resource` papers over this per-attribute, not systemically.
- **No `apply`-time behavior coverage**: these tests never prove the configuration actually succeeds against real GCP (quota, project-level API enablement races, IAM propagation delays). They catch configuration and wiring mistakes, not infrastructure-provisioning failures.
- **More files per concern**: a five-module, two-environment layout is more directories to navigate than one flat `main.tf`, though each file stays small and single-purpose.

### Risks

- **A module's test suite passes while the module still fails a real `apply`** (e.g. a region that doesn't support a given Cloud SQL tier). **Mitigation:** these tests are a floor, not a replacement for a real `plan`/`apply` in `dev` before promoting to `prod`, and for reading the `terraform plan` output by hand on first use of a new resource type.
- **`override_resource` values drift from what the real API would actually return**, masking a real-world failure the mock can no longer represent. **Mitigation:** keep overridden values in the realistic format the regex/schema actually expects (as documented above), and treat any `override_resource` block as something to revisit if the corresponding real resource's schema changes.
- **The `cloud_run_image_has_ignore_changes` rule (below) is a grep-level heuristic**, not a real HCL parse, so it can be fooled by an unrelated `ignore_changes` elsewhere in the same file or miss one split across a `dynamic` block in a way the regex doesn't anticipate. **Mitigation:** the rule's message says exactly what it checked; a false pass here is still backed by the module's own `.tftest.hcl` assertions (see `modules/run/tests/run.tftest.hcl`), which are not heuristic.

## Compliance and Enforcement

### Automated enforcement

- `INFRA-001-terraform-infrastructure-layout-and-testing.rules.ts`:
  - `module-has-version-pin`: every `infra/terraform/modules/*/` and `infra/terraform/envs/*/` directory has a `versions.tf` declaring both `required_version` and a `google` entry in `required_providers`.
  - `module-has-hermetic-tests`: every `infra/terraform/modules/*/` directory has at least one `tests/*.tftest.hcl` file.
  - `cloud_run_image_has_ignore_changes`: any `.tf` file defining a `google_cloud_run_v2_service` or `google_cloud_run_v2_job` resource also contains `ignore_changes` somewhere in that same file. This is a file-level grep heuristic, not a per-resource HCL parse (see Risks).
- `.github/workflows/ci.yml`'s `terraform` job runs `terraform fmt -recursive -check`, then `terraform init -backend=false && terraform validate && terraform test` for every directory under `infra/terraform/`, on every push and pull request.
- Claude Code hooks (`.claude/settings.json`), the same two-point pattern [GEN-002](./GEN-002-typescript-code-harness.md) uses for the application gate:
  - **Edit time**: `.claude/hooks/lint-edited-file.sh` (`PostToolUse` on `Edit|Write`) runs `terraform fmt -check -diff` on a saved `.tf`/`.tftest.hcl` file. No-ops if `terraform` is not on `PATH`.
  - **Done time**: `.claude/hooks/terraform-on-stop.sh` (`Stop`) runs `terraform fmt -recursive -check` plus `init -backend=false && validate && test` across every module and env. No-ops if `terraform` is not installed, or if the working tree has no uncommitted change under `infra/terraform/` (CI is the backstop once a change is committed). Same three-attempt loop guard as `validate-on-stop.sh`.

### Manual enforcement

Reviewers MUST verify that a new or changed module still has no `backend`/`provider` block, that its `tests/*.tftest.hcl` actually exercises the change (not just a pre-existing, unrelated assertion), and — for anything touching `modules/iam/`— that no new grant reaches the `factory-runner` service account beyond `roles/aiplatform.user` (`OVERVIEW.md` D6, [SEC-001](./SEC-001-runner-credential-policy.md)). The runner's "invoker on the server's internal routes" (`OVERVIEW.md` §3.4) is deliberately **not** an IAM grant: `factory-server` must accept public webhook traffic (`allUsers` holds `roles/run.invoker`), so `/internal/runs/*` is protected in application code by verifying the runner service account's OIDC identity token and an active `RUN_ID`. Adding a `roles/run.invoker` member for the runner would grant nothing and suggest a protection that does not exist.

### Exceptions

Exceptions require lead architect approval, documented as a separate ADR.

## References

- [Mastra Application Layout on Bun](./ARCH-001-mastra-application-layout-on-bun.md)
- [Test Strategy for Agent-Driven Development](./GEN-004-test-strategy-for-agent-driven-development.md)
- [Runtime Topology: Service and Job](./ARCH-002-runtime-topology-service-and-job.md) · [Runner Credential Policy](./SEC-001-runner-credential-policy.md)
- `OVERVIEW.md`: §4 (infrastructure table), §5.1–§5.2 (repository layout, IaC), §6 (this ADR's origin, and the open deploy-workflow follow-up)
- `infra/terraform/README.md`: setup steps and the same decisions, written for a human running the commands
- [Terraform test framework](https://developer.hashicorp.com/terraform/language/tests) · [Mocking providers and data](https://developer.hashicorp.com/terraform/language/tests/mocking)
- [hashicorp/google provider: `google_cloud_run_v2_service`](https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/cloud_run_v2_service)

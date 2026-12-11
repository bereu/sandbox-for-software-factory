# Terraform: software factory infrastructure

Implements `OVERVIEW.md` §4–§5.2: Cloud Run service + Job, Cloud SQL, Artifact Registry,
Secret Manager containers, service accounts, and Workload Identity Federation for GitHub Actions.

**Out of scope on purpose** (later phases in `OVERVIEW.md` §6):

- `.github/workflows/deploy.yml` — the deploy pipeline itself. This layer only creates the
  WIF provider and deployer service account it will authenticate as.
- Redis/Memorystore, Cloud KMS, a custom VPC, tenants/installations tables, alerting — all
  Phase 6, or (for the VPC) not needed yet: the Cloud Run ↔ Cloud SQL connection below uses
  the Cloud SQL Auth Proxy that Cloud Run manages for you, authenticated over the Cloud SQL
  Admin API via IAM, not a VPC path.
- **GCP project creation.** `project_id` names an already-existing, otherwise-empty project
  per env. Creating projects is organization-admin work (billing account, folder/org IAM)
  done once, outside this repo.

## Layout

```
bootstrap/        One-time per env: the GCS state bucket Terraform itself needs.
modules/
  registry/        Artifact Registry (one Docker repo, two entrypoints built from it)
  sql/              Cloud SQL for PostgreSQL + database + user (DATA-001)
  secrets/          Secret Manager containers + accessor IAM; the one secret Terraform
                     can legitimately generate (DATABASE_URL) gets a version too
  iam/              Service accounts (server, runner, deployer) + least-privilege roles
                     + the GitHub Actions Workload Identity Federation pool/provider
  run/              Cloud Run service (`factory-server`) + Cloud Run Job (`factory-runner`)
envs/
  dev/   prod/      Root configs that wire the modules together per environment
```

Every module and env has a `tests/*.tftest.hcl` suite that runs against `mock_provider
"google"` — no GCP credentials, project, or network calls, in the same spirit as this
repo's hermetic app tests ([GEN-004](../../.archgate/adrs/GEN-004-test-strategy-for-agent-driven-development.md)).
They assert the specific decisions in `OVERVIEW.md` that are easy to get backwards (see
"Decisions worth re-reading" below), not just "does it plan".

## First-time setup per environment

1. An admin creates an empty GCP project and a billing account link. Note its project ID.
2. `cd bootstrap && terraform init && terraform apply -var project_id=<project-id>` — creates
   the versioned, access-logged GCS bucket Terraform will store state in. Run once; state for
   this step stays local (`bootstrap/terraform.tfstate`, gitignored) since it rarely changes.
3. `cd ../envs/dev` (or `prod`), copy `backend.hcl.example` → `backend.hcl` and
   `terraform.tfvars.example` → `terraform.tfvars`, fill in the bucket name from step 2 and
   the project/GitHub settings.
4. `terraform init -backend-config=backend.hcl`
5. `terraform plan` then `terraform apply`.

`backend.hcl` and `terraform.tfvars` are gitignored: they hold environment-specific names,
not secrets, but they are not portable across environments and don't belong in git.

## Running the tests

```bash
cd infra/terraform/modules/<name> && terraform init && terraform test
cd infra/terraform/envs/dev        && terraform init && terraform test   # composition test
```

`terraform fmt -recursive -check` and `terraform validate` (per directory) are the other two
legs of the CI `terraform` job; see `.github/workflows/ci.yml`.

## Decisions worth re-reading before changing this code

- **`cpu_idle = false` on the server, explicitly.** This is `OVERVIEW.md` D7 (instance-based
  billing, so background work after a webhook ack keeps CPU). The provider's own docs warn
  that once a `resources` block exists at all, an _omitted_ `cpu_idle` is silently treated as
  `false` too — so the explicit value here is load-bearing, not decorative. See
  `modules/run/tests/run.tftest.hcl`.
- **The runner never mounts Cloud SQL and never reads a DB or platform secret** (D6). Only
  `modules/secrets`' `accessor_service_account_email` (the server) gets `secretAccessor`.
- **The GitHub Actions WIF provider sets `attribute_condition`.** GitHub's OIDC issuer is
  shared by every GitHub org, so without a condition scoping to this repo, any public GitHub
  Actions workflow anywhere could impersonate the deployer service account.
- **Cloud SQL `edition = "ENTERPRISE"` is explicit**, because `POSTGRES_16`+ instances default
  to `ENTERPRISE_PLUS`, which only accepts `db-perf-optimized-*` tiers and would fail to apply
  against the shared-core `db-f1-micro` tier dev uses.
- **`lifecycle { ignore_changes = [... .image] }`** on both the service and the job: the
  (future) deploy workflow updates the running image digest directly; re-running
  `terraform apply` must not revert it to the placeholder image.

# Three identities, scoped to exactly what OVERVIEW.md §3.4/D6 describes:
#  - server:   the Cloud Run service. Talks to Cloud SQL, Secret Manager, Vertex AI.
#  - runner:   the Cloud Run Job. Vertex AI only — no DB, no secrets, no platform tokens
#              (a compromised run can't read another tenant's data or the DB).
#  - deployer: GitHub Actions, via Workload Identity Federation. Can push images and
#              roll out the *same already-created* service/job; cannot create or
#              delete infrastructure (that stays a `terraform apply` by a human/CI
#              running under a different, broader identity).

resource "google_service_account" "server" {
  project      = var.project_id
  account_id   = "factory-server"
  display_name = "Software factory: chat server (Cloud Run service)"
}

resource "google_service_account" "runner" {
  project      = var.project_id
  account_id   = "factory-runner"
  display_name = "Software factory: coding task runner (Cloud Run Job)"
}

resource "google_service_account" "deployer" {
  project      = var.project_id
  account_id   = "factory-deployer"
  display_name = "Software factory: CI/CD deployer (GitHub Actions via WIF)"
}

resource "google_project_iam_member" "server_vertex" {
  project = var.project_id
  role    = "roles/aiplatform.user"
  member  = "serviceAccount:${google_service_account.server.email}"
}

resource "google_project_iam_member" "server_cloudsql" {
  project = var.project_id
  role    = "roles/cloudsql.client"
  member  = "serviceAccount:${google_service_account.server.email}"
}

resource "google_project_iam_member" "runner_vertex" {
  project = var.project_id
  role    = "roles/aiplatform.user"
  member  = "serviceAccount:${google_service_account.runner.email}"
}

resource "google_project_iam_member" "deployer_registry_writer" {
  project = var.project_id
  role    = "roles/artifactregistry.writer"
  member  = "serviceAccount:${google_service_account.deployer.email}"
}

resource "google_project_iam_member" "deployer_run_developer" {
  project = var.project_id
  role    = "roles/run.developer" # can roll out new revisions/executions; cannot touch IAM or other services
  member  = "serviceAccount:${google_service_account.deployer.email}"
}

# To deploy a revision running as `server`/`runner`, the deployer must be allowed to
# act as them (impersonation for that one purpose), not just have run.developer.
resource "google_service_account_iam_member" "deployer_acts_as_server" {
  service_account_id = google_service_account.server.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.deployer.email}"
}

resource "google_service_account_iam_member" "deployer_acts_as_runner" {
  service_account_id = google_service_account.runner.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.deployer.email}"
}

resource "google_iam_workload_identity_pool" "github" {
  project                   = var.project_id
  workload_identity_pool_id = "github-actions"
  display_name              = "GitHub Actions"
}

resource "google_iam_workload_identity_pool_provider" "github" {
  project                            = var.project_id
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github-actions"
  display_name                       = "GitHub Actions OIDC"

  attribute_mapping = {
    "google.subject"             = "assertion.sub"
    "attribute.repository"       = "assertion.repository"
    "attribute.repository_owner" = "assertion.repository_owner"
  }

  # Mandatory in practice, not just in principle: token.actions.githubusercontent.com
  # is one shared issuer for every GitHub org, so without this, a workflow in any
  # public repository anywhere could mint a token this pool accepts.
  attribute_condition = "assertion.repository_owner == \"${var.github_owner}\" && assertion.repository == \"${var.github_owner}/${var.github_repository}\""

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account_iam_member" "deployer_wif_binding" {
  service_account_id = google_service_account.deployer.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/${var.github_owner}/${var.github_repository}"
}

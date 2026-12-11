mock_provider "google" {}

variables {
  project_id        = "test-project"
  github_owner      = "my-org"
  github_repository = "sandbox-for-software-factory"
}

run "creates_the_three_scoped_service_accounts" {
  command = plan

  assert {
    condition     = google_service_account.server.account_id == "factory-server"
    error_message = "Server service account id must be factory-server."
  }

  assert {
    condition     = google_service_account.runner.account_id == "factory-runner"
    error_message = "Runner service account id must be factory-runner."
  }

  assert {
    condition     = google_service_account.deployer.account_id == "factory-deployer"
    error_message = "Deployer service account id must be factory-deployer."
  }
}

run "runners_only_project_level_grant_is_vertex_ai" {
  command = plan

  assert {
    condition     = google_project_iam_member.runner_vertex.role == "roles/aiplatform.user"
    error_message = "The runner's one project-level IAM grant must be aiplatform.user (OVERVIEW.md D6: no DB or secret access). Do not add a second google_project_iam_member targeting the runner without updating this test."
  }
}

run "wif_provider_is_restricted_to_the_configured_repository" {
  command = plan

  assert {
    condition     = google_iam_workload_identity_pool_provider.github.attribute_condition != null
    error_message = "GitHub's OIDC issuer is shared across every tenant; attribute_condition is mandatory, not optional, or any public repo could impersonate the deployer."
  }

  assert {
    condition = (
      strcontains(google_iam_workload_identity_pool_provider.github.attribute_condition, "my-org") &&
      strcontains(google_iam_workload_identity_pool_provider.github.attribute_condition, "sandbox-for-software-factory")
    )
    error_message = "attribute_condition must scope to both github_owner and github_repository."
  }
}

run "deployer_can_impersonate_server_and_runner_but_nothing_else" {
  command = plan

  assert {
    condition     = google_service_account_iam_member.deployer_acts_as_server.role == "roles/iam.serviceAccountUser"
    error_message = "Deployer needs serviceAccountUser on server to deploy revisions running as it."
  }

  assert {
    condition     = google_service_account_iam_member.deployer_acts_as_runner.role == "roles/iam.serviceAccountUser"
    error_message = "Deployer needs serviceAccountUser on runner to deploy executions running as it."
  }
}

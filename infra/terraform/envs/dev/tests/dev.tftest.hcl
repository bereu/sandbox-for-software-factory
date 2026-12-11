# Composition test: proves the modules are wired to each other correctly, not just
# that each is individually correct (modules/*/tests/*.tftest.hcl already cover that).
mock_provider "google" {}
mock_provider "random" {}

# google_service_account's `name`/`email` are computed and format-validated by the
# provider wherever another resource consumes them (e.g. service_account_id on
# google_service_account_iam_member). The mock generates each computed attribute
# independently, so its fake `name` doesn't look like a real resource name and a
# plain `apply` run fails schema validation on the *consuming* resource. Override
# with realistic values wherever these feed another resource.
override_resource {
  target = module.iam.google_service_account.server
  values = {
    email = "factory-server@test-project.iam.gserviceaccount.com"
    name  = "projects/test-project/serviceAccounts/factory-server@test-project.iam.gserviceaccount.com"
  }
}

override_resource {
  target = module.iam.google_service_account.runner
  values = {
    email = "factory-runner@test-project.iam.gserviceaccount.com"
    name  = "projects/test-project/serviceAccounts/factory-runner@test-project.iam.gserviceaccount.com"
  }
}

override_resource {
  target = module.iam.google_service_account.deployer
  values = {
    email = "factory-deployer@test-project.iam.gserviceaccount.com"
    name  = "projects/test-project/serviceAccounts/factory-deployer@test-project.iam.gserviceaccount.com"
  }
}

variables {
  project_id        = "test-project"
  region            = "us-central1"
  github_owner      = "my-org"
  github_repository = "sandbox-for-software-factory"
}

run "enables_every_required_api" {
  command = plan

  assert {
    condition = alltrue([
      for api in [
        "run.googleapis.com",
        "sqladmin.googleapis.com",
        "secretmanager.googleapis.com",
        "artifactregistry.googleapis.com",
        "aiplatform.googleapis.com",
        "iam.googleapis.com",
        "iamcredentials.googleapis.com",
        "sts.googleapis.com",
      ] : contains(keys(google_project_service.apis), api)
    ])
    error_message = "Every service the modules depend on must be in local.required_apis."
  }
}

run "server_secret_env_resolves_to_the_secrets_modules_real_secret_ids" {
  # Keyed off computed resource attributes (secret_ids); needs apply, same nuance
  # as modules/sql and modules/secrets.
  command = apply

  assert {
    condition     = output.server_secret_env["OPENAI_API_KEY"] == "openai-api-key"
    error_message = "OPENAI_API_KEY must resolve to the secrets module's real \"openai-api-key\" secret_id, not a hand-typed string that could drift from it."
  }

  assert {
    condition     = output.server_secret_env["DATABASE_URL"] == module.secrets.database_url_secret_id
    error_message = "DATABASE_URL must resolve to the secrets module's database-url secret_id."
  }
}

run "runner_service_account_email_is_exposed_to_the_server_for_oidc_verification" {
  command = apply

  assert {
    condition     = output.server_env["RUNNER_SERVICE_ACCOUNT_EMAIL"] == module.iam.runner_service_account_email
    error_message = "The server needs the runner's own email as a plain env var to verify its OIDC token on /internal/* (OVERVIEW.md D6), and it must be the runner's, not the server's own, email."
  }
}

run "dev_sql_instance_uses_the_default_name" {
  command = plan

  assert {
    condition     = module.sql.instance_name == "factory"
    error_message = "dev should use the module's default instance name."
  }
}

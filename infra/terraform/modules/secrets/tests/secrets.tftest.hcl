mock_provider "google" {}

variables {
  project_id                     = "test-project"
  accessor_service_account_email = "server@test-project.iam.gserviceaccount.com"
  database_url                   = "postgresql://user:pass@/db?host=/cloudsql/test-project:us-central1:factory"
  secret_ids                     = ["openai-api-key", "langfuse-public-key"]
}

run "creates_exactly_one_container_per_requested_secret" {
  command = plan

  assert {
    condition     = length(google_secret_manager_secret.placeholder) == 2
    error_message = "Expected one secret container per entry in secret_ids, no more and no fewer."
  }
}

run "database_url_version_targets_the_database_url_secret" {
  # .id is computed; same plan-vs-apply nuance as modules/sql.
  command = apply

  # There is deliberately no google_secret_manager_secret_version resource for the
  # placeholder secrets in main.tf — only this one exists, which this assertion
  # anchors to the right parent secret so a future refactor can't silently retarget it.
  assert {
    condition     = google_secret_manager_secret_version.database_url.secret == google_secret_manager_secret.database_url.id
    error_message = "The database-url version must attach to the database-url secret, not any other."
  }
}

run "every_secret_including_database_url_grants_accessor_to_the_server_only" {
  command = plan

  assert {
    condition     = length(google_secret_manager_secret_iam_member.placeholder_accessor) == 2
    error_message = "Every placeholder secret must grant secretAccessor to accessor_service_account_email."
  }

  assert {
    condition     = google_secret_manager_secret_iam_member.database_url_accessor.member == "serviceAccount:server@test-project.iam.gserviceaccount.com"
    error_message = "database-url must grant secretAccessor to the server service account specifically."
  }
}

run "database_url_version_carries_the_composed_connection_string" {
  command = apply # secret_data read back from a mocked computed value needs apply, same as modules/sql

  assert {
    condition     = google_secret_manager_secret_version.database_url.secret_data == var.database_url
    error_message = "The database-url secret version must store exactly the connection string modules/sql composed."
  }
}

# Containers only: values come from `gcloud secrets versions add` (or a human) out of
# band, so third-party credentials never pass through `terraform plan`/`apply` output
# or get written into state as anything other than an empty secret.
resource "google_secret_manager_secret" "placeholder" {
  for_each  = toset(var.secret_ids)
  project   = var.project_id
  secret_id = each.value

  replication {
    auto {}
  }
}

resource "google_secret_manager_secret_iam_member" "placeholder_accessor" {
  for_each  = google_secret_manager_secret.placeholder
  project   = var.project_id
  secret_id = each.value.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${var.accessor_service_account_email}"
}

# DATABASE_URL is the one secret Terraform legitimately knows (it composed it from
# modules/sql), so it gets a real version. Treat infra/terraform state as sensitive
# (the README says so); this is the trade-off for not hand-wiring DB credentials.
resource "google_secret_manager_secret" "database_url" {
  project   = var.project_id
  secret_id = "database-url"

  replication {
    auto {}
  }
}

resource "google_secret_manager_secret_version" "database_url" {
  secret      = google_secret_manager_secret.database_url.id
  secret_data = var.database_url
}

resource "google_secret_manager_secret_iam_member" "database_url_accessor" {
  project   = var.project_id
  secret_id = google_secret_manager_secret.database_url.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${var.accessor_service_account_email}"
}

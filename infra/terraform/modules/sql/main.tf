# Password characters are restricted to ones that don't need percent-encoding in a
# postgresql:// URL (DATABASE_URL is composed directly in outputs.tf).
resource "random_password" "mastra" {
  length           = 24
  special          = true
  override_special = "-_."
}

resource "google_sql_database_instance" "factory" {
  project             = var.project_id
  name                = var.instance_name
  region              = var.region
  database_version    = var.database_version
  deletion_protection = var.deletion_protection

  settings {
    tier = var.tier

    # POSTGRES_16+ instances default to ENTERPRISE_PLUS, which only accepts
    # db-perf-optimized-* tiers. Shared-core/custom tiers need this set explicitly
    # (see infra/terraform/README.md).
    edition           = "ENTERPRISE"
    availability_type = var.availability_type

    backup_configuration {
      enabled                        = true
      point_in_time_recovery_enabled = var.availability_type == "REGIONAL"
    }

    ip_configuration {
      # Reachable only through the Cloud SQL Auth Proxy that Cloud Run manages
      # (IAM-authenticated over the Cloud SQL Admin API). No authorized_networks
      # are opened, so the public IP is not a public attack surface on its own.
      ipv4_enabled = true
    }
  }
}

resource "google_sql_database" "mastra" {
  project  = var.project_id
  instance = google_sql_database_instance.factory.name
  name     = var.database_name
}

resource "google_sql_user" "mastra" {
  project  = var.project_id
  instance = google_sql_database_instance.factory.name
  name     = var.database_name
  password = random_password.mastra.result
}

output "connection_name" {
  value       = google_sql_database_instance.factory.connection_name
  description = "Pass to the Cloud Run `cloud_sql_instance` volume (modules/run)."
}

output "instance_name" {
  value = google_sql_database_instance.factory.name
}

output "database_name" {
  value = google_sql_database.mastra.name
}

output "user_name" {
  value = google_sql_user.mastra.name
}

output "password" {
  value     = random_password.mastra.result
  sensitive = true
}

output "database_url" {
  # Unix-socket form, matching the volume Cloud Run mounts at /cloudsql (DATA-001,
  # ARCH-001): node-postgres and every other Postgres client reads `host` as a
  # socket directory when given this query-string form.
  value       = "postgresql://${google_sql_user.mastra.name}:${random_password.mastra.result}@/${google_sql_database.mastra.name}?host=/cloudsql/${google_sql_database_instance.factory.connection_name}"
  sensitive   = true
  description = "Store this as the DATABASE_URL secret version (modules/secrets); never as a plain env var."
}

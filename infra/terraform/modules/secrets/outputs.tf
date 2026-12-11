output "secret_ids" {
  value       = { for k, v in google_secret_manager_secret.placeholder : k => v.secret_id }
  description = "Map of requested secret name -> Secret Manager secret_id, for modules/run's secret_env."
}

output "database_url_secret_id" {
  value = google_secret_manager_secret.database_url.secret_id
}

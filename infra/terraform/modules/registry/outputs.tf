output "repository_id" {
  value = google_artifact_registry_repository.factory.repository_id
}

output "repository_url" {
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.factory.repository_id}"
  description = "Push images here, e.g. `<repository_url>/factory:<sha>`."
}

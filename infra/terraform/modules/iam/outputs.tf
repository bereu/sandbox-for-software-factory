output "server_service_account_email" {
  value = google_service_account.server.email
}

output "runner_service_account_email" {
  value = google_service_account.runner.email
}

output "deployer_service_account_email" {
  value = google_service_account.deployer.email
}

output "workload_identity_provider" {
  value       = google_iam_workload_identity_pool_provider.github.name
  description = "Full resource name for `google-github-actions/auth`'s workload_identity_provider input."
}

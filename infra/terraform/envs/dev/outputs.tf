output "service_url" {
  value = module.run.service_url
}

output "repository_url" {
  value = module.registry.repository_url
}

output "workload_identity_provider" {
  value = module.iam.workload_identity_provider
}

output "deployer_service_account_email" {
  value = module.iam.deployer_service_account_email
}

output "server_env" {
  value       = local.server_env
  description = "Plain env vars on factory-server. Also doubles as the composition test's view into how module.run was called."
}

output "server_secret_env" {
  value       = local.secret_env
  description = "Env var name -> Secret Manager secret_id on factory-server (ids, never values)."
}

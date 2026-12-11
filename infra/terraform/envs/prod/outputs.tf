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
  value = local.server_env
}

output "server_secret_env" {
  value = local.secret_env
}

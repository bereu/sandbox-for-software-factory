locals {
  required_apis = [
    "run.googleapis.com",
    "sqladmin.googleapis.com",
    "secretmanager.googleapis.com",
    "artifactregistry.googleapis.com",
    "aiplatform.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "sts.googleapis.com",
  ]

  server_env = {
    NODE_ENV                     = "production"
    RUNNER_SERVICE_ACCOUNT_EMAIL = module.iam.runner_service_account_email
  }

  secret_env = {
    DATABASE_URL        = module.secrets.database_url_secret_id
    OPENAI_API_KEY      = module.secrets.secret_ids["openai-api-key"]
    LANGFUSE_PUBLIC_KEY = module.secrets.secret_ids["langfuse-public-key"]
    LANGFUSE_SECRET_KEY = module.secrets.secret_ids["langfuse-secret-key"]
  }

  job_env = {
    NODE_ENV = "production"
  }
}

resource "google_project_service" "apis" {
  for_each           = toset(local.required_apis)
  project            = var.project_id
  service            = each.value
  disable_on_destroy = false
}

module "registry" {
  source = "../../modules/registry"

  project_id = var.project_id
  region     = var.region

  depends_on = [google_project_service.apis]
}

module "iam" {
  source = "../../modules/iam"

  project_id        = var.project_id
  github_owner      = var.github_owner
  github_repository = var.github_repository

  depends_on = [google_project_service.apis]
}

module "sql" {
  source = "../../modules/sql"

  project_id          = var.project_id
  region              = var.region
  tier                = var.sql_tier
  availability_type   = "REGIONAL" # HA is not optional in prod (also turns on PITR)
  deletion_protection = true

  depends_on = [google_project_service.apis]
}

module "secrets" {
  source = "../../modules/secrets"

  project_id                     = var.project_id
  accessor_service_account_email = module.iam.server_service_account_email
  database_url                   = module.sql.database_url

  depends_on = [google_project_service.apis]
}

module "run" {
  source = "../../modules/run"

  project_id                   = var.project_id
  region                       = var.region
  deletion_protection          = true
  server_service_account_email = module.iam.server_service_account_email
  runner_service_account_email = module.iam.runner_service_account_email
  cloudsql_connection_name     = module.sql.connection_name

  image = var.image # null keeps the module's placeholder default

  server_env = local.server_env
  secret_env = local.secret_env
  job_env    = local.job_env

  depends_on = [module.iam, module.secrets]
}

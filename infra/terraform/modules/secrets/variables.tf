variable "project_id" {
  type        = string
  description = "GCP project that owns the secrets."
}

variable "accessor_service_account_email" {
  type        = string
  description = "The only identity granted secretAccessor on every secret here (the server; OVERVIEW.md D6 — the runner never gets this)."
}

variable "database_url" {
  type        = string
  sensitive   = true
  description = "Connection string from modules/sql. Terraform can legitimately generate this, so it gets an initial version; the others don't."
}

variable "secret_ids" {
  type        = list(string)
  description = "Secret containers to create with no version. Values are populated out-of-band (gcloud, or a human), never through Terraform state."
  default = [
    "openai-api-key",
    "slack-signing-secret",
    "slack-bot-token",
    "linear-webhook-secret",
    "linear-api-key",
    "github-app-private-key",
    "langfuse-public-key",
    "langfuse-secret-key",
  ]
}

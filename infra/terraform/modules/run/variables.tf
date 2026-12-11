variable "project_id" {
  type        = string
  description = "GCP project that owns the service and job."
}

variable "region" {
  type        = string
  description = "Cloud Run region, e.g. us-central1."
}

variable "image" {
  type        = string
  description = "Image for both the service and the job (OVERVIEW.md §5.1: one image, two commands). Placeholder until the real build/deploy pipeline exists; see the lifecycle.ignore_changes note in each resource."
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
  nullable    = false # an env root may pass its own (possibly null) variable through; null must fall back to this default, not reach the provider as an empty image
}

variable "deletion_protection" {
  type        = bool
  default     = true
  description = "Set false only for disposable dev resources."
}

variable "server_service_account_email" {
  type        = string
  description = "From modules/iam. Has Cloud SQL + Secret Manager + Vertex AI access."
}

variable "runner_service_account_email" {
  type        = string
  description = "From modules/iam. Vertex AI only — never passed a Cloud SQL volume."
}

variable "cloudsql_connection_name" {
  type        = string
  description = "From modules/sql. Mounted on the service only."
}

variable "server_min_instances" {
  type        = number
  default     = 1
  description = "OVERVIEW.md D7: at least 1, so Linear's 10s first-activity deadline never pays a cold start."
}

variable "server_max_instances" {
  type        = number
  default     = 1
  description = "OVERVIEW.md D8: capped at 1 until Redis-backed multi-instance dedup (Mastra Channels) is added."
}

variable "server_env" {
  type        = map(string)
  default     = {}
  description = "Plain (non-secret) environment variables for the server."
}

variable "secret_env" {
  type        = map(string)
  default     = {}
  description = "Env var name -> Secret Manager secret_id, mounted on the server via value_source.secret_key_ref (version \"latest\")."
}

variable "job_env" {
  type        = map(string)
  default     = {}
  description = "Plain environment variables for the runner. No secret_env equivalent: the runner holds no platform/DB secrets (OVERVIEW.md D6)."
}

variable "job_command" {
  type        = list(string)
  default     = ["bun", "src/runner.ts"]
  description = "Overrides the image's default command so one image serves both entrypoints."
}

variable "job_max_retries" {
  type        = number
  default     = 1
  description = "OVERVIEW.md §4: one retry per task execution."
}

variable "job_timeout" {
  type        = string
  default     = "7200s"
  description = "Per-execution timeout (seconds, as a Duration string). 2h default; override per repo class."
}

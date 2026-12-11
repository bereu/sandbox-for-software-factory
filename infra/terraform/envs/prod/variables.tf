variable "project_id" {
  type        = string
  description = "The prod GCP project (OVERVIEW.md §4: factory-prod)."
}

variable "region" {
  type    = string
  default = "us-central1"
}

variable "github_owner" {
  type        = string
  description = "GitHub org/user allowed to deploy via Workload Identity Federation."
}

variable "github_repository" {
  type    = string
  default = "sandbox-for-software-factory"
}

variable "image" {
  type        = string
  description = "Leave the module default (a public placeholder) until the deploy workflow exists."
  default     = null
}

variable "sql_tier" {
  type        = string
  default     = "db-custom-2-8192" # 2 vCPU / 8 GiB; dev stays on the shared-core default
  description = "Prod gets a dedicated-core tier; HA (availability_type) is fixed to REGIONAL below, not left to a variable, since prod HA is not optional."
}

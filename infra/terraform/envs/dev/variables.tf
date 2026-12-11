variable "project_id" {
  type        = string
  description = "The dev GCP project (OVERVIEW.md §4: factory-dev)."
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

variable "project_id" {
  type        = string
  description = "GCP project that owns the service accounts and WIF pool."
}

variable "github_owner" {
  type        = string
  description = "GitHub org or user that owns the repository allowed to deploy, e.g. \"my-org\"."
}

variable "github_repository" {
  type        = string
  description = "Repository name (without the owner), e.g. \"sandbox-for-software-factory\"."
}

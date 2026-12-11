variable "project_id" {
  type        = string
  description = "GCP project that owns the repository."
}

variable "region" {
  type        = string
  description = "Artifact Registry location, e.g. us-central1."
}

variable "repository_id" {
  type        = string
  description = "Repository name. One repository holds both entrypoints (OVERVIEW.md §5.1: one image, two commands)."
  default     = "factory"
}

variable "keep_count" {
  type        = number
  description = "How many most-recent image versions per tag to retain before cleanup deletes the rest."
  default     = 10
}

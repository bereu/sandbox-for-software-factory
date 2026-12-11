variable "project_id" {
  type        = string
  description = "The already-existing, empty GCP project for this environment."
}

variable "bucket_name" {
  type        = string
  description = "Name of the GCS bucket that will hold envs/<name> Terraform state."
  default     = null
}

variable "location" {
  type        = string
  description = "Bucket location. A multi-region is fine for state (small objects, low traffic)."
  default     = "US"
}

locals {
  bucket_name = coalesce(var.bucket_name, "${var.project_id}-tfstate")
}

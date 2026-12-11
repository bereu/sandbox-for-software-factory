variable "project_id" {
  type        = string
  description = "GCP project that owns the instance."
}

variable "region" {
  type        = string
  description = "Cloud SQL region, e.g. us-central1."
}

variable "instance_name" {
  type        = string
  default     = "factory"
  description = "Cloud SQL instance name."
}

variable "database_name" {
  type        = string
  default     = "mastra"
  description = "Database Mastra storage connects to (DATA-001)."
}

variable "database_version" {
  type        = string
  default     = "POSTGRES_17"
  description = "Cloud SQL Postgres major version."
}

variable "tier" {
  type        = string
  default     = "db-f1-micro"
  description = "Machine tier. Shared-core tiers (db-f1-micro, db-g1-small) require edition=ENTERPRISE."
}

variable "availability_type" {
  type        = string
  default     = "ZONAL"
  description = "ZONAL (dev) or REGIONAL (prod HA). REGIONAL also turns on point-in-time recovery."

  validation {
    condition     = contains(["ZONAL", "REGIONAL"], var.availability_type)
    error_message = "availability_type must be ZONAL or REGIONAL."
  }
}

variable "deletion_protection" {
  type        = bool
  default     = true
  description = "Set false only for disposable dev instances."
}

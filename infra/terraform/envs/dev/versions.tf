terraform {
  required_version = ">= 1.9"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.12"
    }
  }

  backend "gcs" {
    # bucket/prefix supplied via `terraform init -backend-config=backend.hcl`
    # (copy backend.hcl.example). The bucket comes from ../../bootstrap.
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

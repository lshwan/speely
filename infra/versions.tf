terraform {
  required_version = ">= 1.9"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.7"
    }
  }

  # Bucket comes from `terraform init -backend-config=...`; see README.md.
  backend "gcs" {
    prefix = "speely/production"
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
  zone    = local.zone

  # The Billing Budgets API needs a quota project when called with user credentials.
  user_project_override = true
  billing_project       = var.project_id
}

terraform {
  required_version = ">= 1.9"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.7"
    }
  }

  # Created by infra/scripts/bootstrap-state.sh as <project_id>-tfstate.
  backend "gcs" {
    bucket = "speely-tfstate"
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

#!/bin/bash
# One-time: enables the APIs Terraform needs to start and creates the versioned state bucket.
# Usage: infra/scripts/bootstrap-state.sh PROJECT_ID REGION
set -euo pipefail

project_id="${1:?Usage: bootstrap-state.sh PROJECT_ID REGION}"
region="${2:?Usage: bootstrap-state.sh PROJECT_ID REGION}"
state_bucket="${project_id}-tfstate"

gcloud services enable --project "$project_id" \
  cloudresourcemanager.googleapis.com serviceusage.googleapis.com storage.googleapis.com \
  billingbudgets.googleapis.com cloudbilling.googleapis.com compute.googleapis.com monitoring.googleapis.com

if gcloud storage buckets describe "gs://${state_bucket}" --project "$project_id" >/dev/null 2>&1; then
  echo "State bucket gs://${state_bucket} already exists"
else
  gcloud storage buckets create "gs://${state_bucket}" --project "$project_id" --location "$region" \
    --uniform-bucket-level-access --public-access-prevention
fi

gcloud storage buckets update "gs://${state_bucket}" --versioning

echo "State bucket gs://${state_bucket} is ready; next: terraform -chdir=infra init"

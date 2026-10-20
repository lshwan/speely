# Optional keyless deploys from GitHub Actions; nothing here exists unless enable_github_deploy.

locals {
  github_deploy_count = var.enable_github_deploy ? 1 : 0
}

resource "google_iam_workload_identity_pool" "github" {
  count = local.github_deploy_count

  workload_identity_pool_id = "github"
  display_name              = "GitHub Actions"

  depends_on = [google_project_service.enabled]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  count = local.github_deploy_count

  workload_identity_pool_id          = google_iam_workload_identity_pool.github[0].workload_identity_pool_id
  workload_identity_pool_provider_id = "github-actions"
  display_name                       = "GitHub Actions OIDC"

  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.repository" = "assertion.repository"
    "attribute.ref"        = "assertion.ref"
  }

  attribute_condition = "assertion.repository == \"${var.github_repository}\" && assertion.ref == \"${var.github_deploy_ref}\""

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }

  lifecycle {
    precondition {
      condition     = can(regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", var.github_repository))
      error_message = "Set github_repository to owner/name when enable_github_deploy is true."
    }
  }
}

resource "google_service_account" "deploy" {
  count = local.github_deploy_count

  account_id   = "${local.name}-deploy"
  display_name = "Speely GitHub deploy"
  description  = "Pushes server images and restarts the server over IAP SSH."

  depends_on = [google_project_service.enabled]
}

resource "google_service_account_iam_member" "deploy_federation" {
  count = local.github_deploy_count

  service_account_id = google_service_account.deploy[0].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github[0].name}/attribute.repository/${var.github_repository}"
}

resource "google_artifact_registry_repository_iam_member" "deploy_pushes" {
  count = local.github_deploy_count

  repository = google_artifact_registry_repository.server.name
  location   = google_artifact_registry_repository.server.location
  role       = "roles/artifactregistry.writer"
  member     = google_service_account.deploy[0].member
}

resource "google_compute_instance_iam_member" "deploy_logs_in" {
  count = local.github_deploy_count

  instance_name = google_compute_instance.server.name
  zone          = google_compute_instance.server.zone
  role          = "roles/compute.osAdminLogin"
  member        = google_service_account.deploy[0].member
}

# OS Login to a VM that runs as a service account requires acting as that account.
resource "google_service_account_iam_member" "deploy_acts_as_runtime" {
  count = local.github_deploy_count

  service_account_id = google_service_account.runtime.name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.deploy[0].member
}

resource "google_project_iam_member" "deploy_reaches_vm" {
  for_each = var.enable_github_deploy ? toset(["roles/iap.tunnelResourceAccessor", "roles/compute.viewer"]) : toset([])

  project = var.project_id
  role    = each.value
  member  = google_service_account.deploy[0].member

  depends_on = [google_project_service.enabled]
}

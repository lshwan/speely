resource "google_service_account" "runtime" {
  account_id   = "${local.name}-runtime"
  display_name = "Speely VM runtime"
  description  = "Reads the Speely secrets, pulls the server image, writes backups, logs and traces. Nothing else."

  depends_on = [google_project_service.enabled]
}

resource "google_secret_manager_secret_iam_member" "runtime_reads" {
  for_each = {
    typesafe_api_key = google_secret_manager_secret.typesafe_api_key.id
    resend_api_key   = google_secret_manager_secret.resend_api_key.id
    backup_key       = google_secret_manager_secret.backup_key.id
    # Unused until the cutover points the server at Postgres.
    database_password = google_secret_manager_secret.database_password.id
  }

  secret_id = each.value
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.runtime.member
}

# Create-only: the VM can add backups but cannot read, overwrite or delete them.
resource "google_storage_bucket_iam_member" "runtime_writes_backups" {
  bucket = google_storage_bucket.backups.name
  role   = "roles/storage.objectCreator"
  member = google_service_account.runtime.member
}

resource "google_artifact_registry_repository_iam_member" "runtime_pulls" {
  repository = google_artifact_registry_repository.server.name
  location   = google_artifact_registry_repository.server.location
  role       = "roles/artifactregistry.reader"
  member     = google_service_account.runtime.member
}

resource "google_project_iam_member" "runtime_telemetry" {
  # cloudtrace.agent is used only by the collector sidecar; the server's uid cannot reach the token.
  for_each = toset(["roles/logging.logWriter", "roles/monitoring.metricWriter", "roles/cloudtrace.agent"])

  project = var.project_id
  role    = each.value
  member  = google_service_account.runtime.member

  depends_on = [google_project_service.enabled]
}

# The project's default compute service account gets roles/editor at creation. Nothing runs
# as it (the VM uses speely-runtime), so the grant is removed rather than left dormant.
resource "google_project_iam_member_remove" "default_compute_editor" {
  project = var.project_id
  role    = "roles/editor"
  member  = "serviceAccount:${data.google_project.current.number}-compute@developer.gserviceaccount.com"

  # The account and its grant appear when the Compute API is enabled; remove it afterwards.
  depends_on = [google_project_service.enabled]
}

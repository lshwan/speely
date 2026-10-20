resource "google_storage_bucket" "backups" {
  name                        = "${var.project_id}-${local.name}-backups"
  location                    = var.region
  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  # Deleted backups must really be gone after the retention period, not held as soft-deleted.
  soft_delete_policy {
    retention_duration_seconds = 0
  }

  lifecycle_rule {
    condition {
      age = var.backup_retention_days
    }

    action {
      type = "Delete"
    }
  }

  depends_on = [google_project_service.enabled]
}

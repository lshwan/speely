resource "google_artifact_registry_repository" "server" {
  repository_id = local.name
  location      = var.region
  format        = "DOCKER"
  description   = "Speely server images"

  cleanup_policy_dry_run = false

  # Toward the 0.5 GB free tier: keeps the five newest images and deletes others after 30 days.
  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"

    most_recent_versions {
      keep_count = 5
    }
  }

  cleanup_policies {
    id     = "delete-old"
    action = "DELETE"

    condition {
      tag_state  = "ANY"
      older_than = "2592000s"
    }
  }

  depends_on = [google_project_service.enabled]
}

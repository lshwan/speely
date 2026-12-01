locals {
  # Each push of a buildx image is three versions (index, linux/amd64 manifest, attestation), and
  # the keep count counts versions, so this keeps about five builds.
  registry_recent_versions_kept = 15
}

resource "google_artifact_registry_repository" "server" {
  repository_id = local.name
  location      = var.region
  format        = "DOCKER"
  description   = "Speely server images"

  cleanup_policy_dry_run = false

  # KEEP wins over DELETE. The VM pulls release_tag on every start, so that image is never deleted,
  # however old; a kept index keeps the manifests it references. tag_prefixes is prefix-only.
  cleanup_policies {
    id     = "keep-release"
    action = "KEEP"

    condition {
      tag_state    = "TAGGED"
      tag_prefixes = [local.release_tag]
    }
  }

  # Bounds storage cost: keeps the newest builds and deletes the rest after 30 days.
  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"

    most_recent_versions {
      keep_count = local.registry_recent_versions_kept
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

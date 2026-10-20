# Empty slots only. Values are added with `gcloud secrets versions add` (README.md) and
# never pass through Terraform, its state or any file.

resource "google_secret_manager_secret" "typesafe_api_key" {
  secret_id = "typesafe-api-key"

  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }

  depends_on = [google_project_service.enabled]
}

resource "google_secret_manager_secret" "resend_api_key" {
  secret_id = "resend-api-key"

  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }

  depends_on = [google_project_service.enabled]
}

resource "google_secret_manager_secret" "backup_key" {
  secret_id = "backup-key"

  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }

  depends_on = [google_project_service.enabled]
}

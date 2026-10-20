locals {
  zone             = "${var.region}-a"
  name             = "speely"
  server_port      = 8787
  data_mount       = "/mnt/disks/speely"
  data_device_name = "speely-data"

  ledger_container_directory = "/data"
  ledger_container_file      = "${local.ledger_container_directory}/speely.sqlite"
  # Account-deletion and consent-withdrawal entries, uploaded next to the backups.
  privacy_log_container_directory = "/privacy-log"

  registry_host = "${var.region}-docker.pkg.dev"
  server_image  = "${local.registry_host}/${var.project_id}/${google_artifact_registry_repository.server.repository_id}/server"
  caddy_image   = "caddy:2.11.7"
  # Images the VM runs; deploys move this tag (infra/scripts/deploy.sh).
  release_tag = "production"

  mail_from = "${var.mail_sender_name} <noreply@${var.domain}>"
  # Web origin plus the Capacitor shells: Android (androidScheme https) and iOS.
  allowed_origins = ["https://${var.domain}", "https://localhost", "capacitor://localhost"]

  server_secret_environment = {
    TYPESAFE_API_KEY    = google_secret_manager_secret.typesafe_api_key.secret_id
    SPEELY_MAIL_API_KEY = google_secret_manager_secret.resend_api_key.secret_id
  }

  backup_secret_environment = {
    SPEELY_BACKUP_KEY = google_secret_manager_secret.backup_key.secret_id
  }

  server_environment = {
    NODE_ENV                         = "production"
    PORT                             = tostring(local.server_port)
    SPEELY_DB                        = local.ledger_container_file
    SPEELY_PRIVACY_LOG_DIRECTORY     = local.privacy_log_container_directory
    SPEELY_ORIGINS                   = join(",", local.allowed_origins)
    SPEELY_TRUST_PROXY               = "127.0.0.1"
    SPEELY_PUBLIC_WEB_ORIGIN         = "https://${var.domain}"
    SPEELY_MAIL_PROVIDER             = "resend"
    SPEELY_MAIL_FROM                 = local.mail_from
    SPEELY_MODEL_MONTHLY_BYTES       = format("%d", var.model_monthly_bytes)
    SPEELY_MODEL_USER_MONTHLY_BYTES  = format("%d", var.model_user_monthly_bytes)
    SPEELY_ANDROID_CERT_FINGERPRINTS = join(",", var.android_app_link_fingerprints)
    SPEELY_IOS_APP_IDS               = join(",", var.ios_app_link_app_ids)
  }
}

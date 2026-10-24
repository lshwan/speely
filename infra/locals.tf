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

  # Google front ends: where load-balanced requests and health checks reach the VM from.
  google_front_end_ranges = ["35.191.0.0/16", "130.211.0.0/22"]

  # The LB appends "<client>, <forwarding-rule IP>" after whatever the client sent, and connects
  # from a front-end range, so the first untrusted hop from the right is the real client.
  trusted_proxies = concat(local.google_front_end_ranges, [google_compute_global_address.edge.address])

  registry_host = "${var.region}-docker.pkg.dev"
  server_image  = "${local.registry_host}/${var.project_id}/${google_artifact_registry_repository.server.repository_id}/server"
  # Pinned by digest: the googlecloud exporter ships only in the contrib build.
  collector_image = "otel/opentelemetry-collector-contrib:0.162.0@sha256:39923a8e431bd1f57be82411999d389fcfe40857492e4365456d97a4c1f74be6"
  # The collector's own uid, distinct from the server's APP_UID that iptables keeps off the metadata server.
  collector_uid       = "10001"
  collector_otlp_port = 4318
  # Images the VM runs; deploys move this tag (infra/scripts/deploy.sh).
  release_tag = "production"
  # systemd TimeoutStartSec for the units that pull an image before starting. A fresh VM pulls every
  # layer, which outlasts systemd's default start timeout; 10 min leaves a wide margin while an
  # unreachable registry still fails the start. Staging's server_unit_timeout_seconds (900) must
  # stay above this plus the units' RestartSec (30 s).
  container_start_timeout = "10min"

  mail_from = "${var.mail_sender_name} <${coalesce(var.mail_sender_address, "noreply@${var.domain}")}>"
  # Web origin plus the Capacitor shells: Android (androidScheme https) and iOS.
  allowed_origins = ["https://${var.domain}", "https://localhost", "capacitor://localhost"]

  # The server and the nightly backup open the same ledger; the SQLite file stays on disk either way.
  ledger_environment = var.ledger_database == "postgres" ? tomap({
    SPEELY_DATABASE_URL    = "postgres://${local.database_role}@${google_compute_address.database.address}:${local.database_port}/${local.database_ledger}"
    SPEELY_DATABASE_SCHEMA = local.database_schema
    }) : tomap({
    SPEELY_DB = local.ledger_container_file
  })
  ledger_secret_environment = var.ledger_database == "postgres" ? local.database_secret_environment : {}

  server_secret_environment = merge({
    TYPESAFE_API_KEY    = google_secret_manager_secret.typesafe_api_key.secret_id
    SPEELY_MAIL_API_KEY = google_secret_manager_secret.resend_api_key.secret_id
  }, local.ledger_secret_environment)

  backup_secret_environment = merge({
    SPEELY_BACKUP_KEY = google_secret_manager_secret.backup_key.secret_id
  }, local.ledger_secret_environment)

  server_environment = merge(local.ledger_environment, {
    NODE_ENV                         = "production"
    PORT                             = tostring(local.server_port)
    SPEELY_PRIVACY_LOG_DIRECTORY     = local.privacy_log_container_directory
    SPEELY_ORIGINS                   = join(",", local.allowed_origins)
    SPEELY_LISTEN_HOST               = "0.0.0.0"
    SPEELY_TRUST_PROXY               = join(",", local.trusted_proxies)
    SPEELY_PUBLIC_WEB_ORIGIN         = "https://${var.domain}"
    SPEELY_MAIL_PROVIDER             = "resend"
    SPEELY_MAIL_FROM                 = local.mail_from
    SPEELY_MODEL_MONTHLY_BYTES       = format("%d", var.model_monthly_bytes)
    SPEELY_MODEL_USER_MONTHLY_BYTES  = format("%d", var.model_user_monthly_bytes)
    SPEELY_ANDROID_CERT_FINGERPRINTS = join(",", var.android_app_link_fingerprints)
    SPEELY_IOS_APP_IDS               = join(",", var.ios_app_link_app_ids)
    SPEELY_LOG_LEVEL                 = var.server_log_level
    SPEELY_GCP_PROJECT               = var.project_id
    SPEELY_OTLP_TRACES_ENDPOINT      = "http://127.0.0.1:${local.collector_otlp_port}/v1/traces"
    SPEELY_TRACE_SAMPLE_RATIO        = tostring(var.trace_sample_ratio)
  })
}

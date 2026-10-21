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

  vm_public_edge        = var.edge_cutover_stage != "load_balancer_only"
  apex_on_load_balancer = var.edge_cutover_stage != "vm_serves_apex"

  # Google front ends: where load-balanced requests and health checks reach the VM from.
  google_front_end_ranges = ["35.191.0.0/16", "130.211.0.0/22"]

  # The LB appends "<client>, <forwarding-rule IP>" after whatever the client sent, and connects
  # from a front-end range, so the first untrusted hop from the right is the real client.
  # 127.0.0.1 is Caddy, which overwrites X-Forwarded-For with the address it saw.
  trusted_proxies = concat(
    local.vm_public_edge ? ["127.0.0.1"] : [],
    local.google_front_end_ranges,
    [google_compute_global_address.edge.address],
  )

  registry_host = "${var.region}-docker.pkg.dev"
  server_image  = "${local.registry_host}/${var.project_id}/${google_artifact_registry_repository.server.repository_id}/server"
  caddy_image   = "caddy:2.11.7"
  # Pinned by digest: the googlecloud exporter ships only in the contrib build.
  collector_image = "otel/opentelemetry-collector-contrib:0.162.0@sha256:39923a8e431bd1f57be82411999d389fcfe40857492e4365456d97a4c1f74be6"
  # The collector's own uid, distinct from the server's APP_UID that iptables keeps off the metadata server.
  collector_uid       = "10001"
  collector_otlp_port = 4318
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
  }
}

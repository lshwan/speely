resource "google_compute_disk" "data" {
  name = local.data_device_name
  type = "pd-standard"
  zone = local.zone
  size = var.data_disk_size_gb

  # The ledger lives here; destroying it destroys every user's data.
  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.enabled]
}

locals {
  host_environment = join("\n", [for key, value in {
    PROJECT_ID            = var.project_id
    REGISTRY_HOST         = local.registry_host
    SERVER_IMAGE          = "${local.server_image}:${local.release_tag}"
    CADDY_IMAGE           = local.vm_public_edge ? local.caddy_image : ""
    SERVER_PORT           = tostring(local.server_port)
    PUBLIC_WEB_PORTS      = local.vm_public_edge ? "80 443" : ""
    LOAD_BALANCER_RANGES  = join(" ", local.google_front_end_ranges)
    DATA_MOUNT            = local.data_mount
    DATA_DEVICE_NAME      = local.data_device_name
    LEDGER_DIRECTORY      = local.ledger_container_directory
    LEDGER_FILE           = local.ledger_container_file
    PRIVACY_LOG_DIRECTORY = local.privacy_log_container_directory
    APP_UID               = "1000"
    COLLECTOR_IMAGE       = local.collector_image
    COLLECTOR_UID         = local.collector_uid
    BACKUP_BUCKET         = google_storage_bucket.backups.name
    SERVER_SECRETS        = join(" ", [for name, secret in local.server_secret_environment : "${name}=${secret}"])
    BACKUP_SECRETS        = join(" ", [for name, secret in local.backup_secret_environment : "${name}=${secret}"])
  } : "${key}=\"${value}\""])

  # Docker --env-file format: KEY=value taken literally, no quotes.
  server_environment_file = join("\n", [for key, value in local.server_environment : "${key}=${value}"])

  cloud_init = templatefile("${path.module}/vm/cloud-init.yaml.tftpl", {
    host_environment           = local.host_environment
    server_environment         = local.server_environment_file
    vm_public_edge             = local.vm_public_edge
    caddyfile                  = local.vm_public_edge ? templatefile("${path.module}/vm/Caddyfile.tftpl", { domain = var.domain, server_port = local.server_port }) : ""
    prepare_host_script        = file("${path.module}/vm/prepare-host.sh")
    fetch_secrets_script       = file("${path.module}/vm/fetch-secrets.sh")
    backup_script              = file("${path.module}/vm/backup.sh")
    privacy_log_upload_script  = file("${path.module}/vm/privacy-log-upload.sh")
    collector_config           = templatefile("${path.module}/vm/otel-collector.yaml.tftpl", { project_id = var.project_id, otlp_port = local.collector_otlp_port })
    privacy_log_host_directory = "${local.data_mount}/privacy-log"
    # 03:00 Asia/Seoul.
    backup_time_utc = "18:00:00"
  })
}

resource "google_compute_instance" "server" {
  name         = local.name
  machine_type = var.machine_type
  zone         = local.zone
  tags         = [local.name]

  boot_disk {
    initialize_params {
      # The family, not a resolved image: a new cos-stable release must not replace the VM.
      image = "cos-cloud/cos-stable"
      type  = "pd-standard"
      size  = 10
    }
  }

  attached_disk {
    source      = google_compute_disk.data.id
    device_name = local.data_device_name
  }

  network_interface {
    subnetwork = google_compute_subnetwork.main.id

    dynamic "access_config" {
      for_each = google_compute_address.web

      content {
        nat_ip       = access_config.value.address
        network_tier = var.network_tier
      }
    }
  }

  service_account {
    email  = google_service_account.runtime.email
    scopes = ["cloud-platform"]
  }

  shielded_instance_config {
    enable_secure_boot          = true
    enable_vtpm                 = true
    enable_integrity_monitoring = true
  }

  metadata = {
    user-data              = local.cloud_init
    enable-oslogin         = "TRUE"
    block-project-ssh-keys = "TRUE"
    google-logging-enabled = "true"
    cos-update-strategy    = "update_enabled"
  }

  allow_stopping_for_update = true

  depends_on = [
    google_secret_manager_secret_iam_member.runtime_reads,
    google_storage_bucket_iam_member.runtime_writes_backups,
    google_artifact_registry_repository_iam_member.runtime_pulls,
  ]
}

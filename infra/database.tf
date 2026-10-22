# The ledger's Postgres server: its own VM and disk, no external IP, reachable only from the
# app VM over the private network (network.tf).

locals {
  database_name             = "${local.name}-database"
  database_data_device_name = "${local.database_name}-data"
  database_data_mount       = "/mnt/disks/speely-database"
  database_port             = 5432
  # The image's postgres uid, which iptables keeps off the metadata server.
  database_postgres_uid = "999"
  # Pinned by digest; the major version matches the embedded Postgres the tests run on.
  database_image = "postgres:17.10-bookworm@sha256:9b18b78397054fce88a9552e9d5a3ad5bb7fd258c5b3cc1c5028e46373d6ea8f"
  # The app's login role, its database and the ledger schema it owns (PostgresOptions.schema).
  database_role   = "speely"
  database_ledger = "speely"
  database_schema = "ledger"

  database_secret_environment = {
    SPEELY_DATABASE_PASSWORD = google_secret_manager_secret.database_password.secret_id
  }

  database_host_environment = join("\n", [for key, value in {
    PROJECT_ID               = var.project_id
    POSTGRES_IMAGE           = local.database_image
    POSTGRES_UID             = local.database_postgres_uid
    DATABASE_ADDRESS         = google_compute_address.database.address
    DATABASE_PORT            = tostring(local.database_port)
    DATABASE_MAX_CONNECTIONS = tostring(var.database_max_connections)
    SERVER_SUBNET            = google_compute_subnetwork.main.ip_cidr_range
    DATA_MOUNT               = local.database_data_mount
    DATA_DEVICE_NAME         = local.database_data_device_name
    DATABASE_SECRETS         = join(" ", [for name, secret in local.database_secret_environment : "${name}=${secret}"])
  } : "${key}=\"${value}\""])

  # Docker --env-file format: KEY=value taken literally, no quotes.
  database_environment_file = join("\n", [for key, value in {
    POSTGRES_INITDB_ARGS   = "--locale=C --encoding=UTF8"
    SPEELY_DATABASE_ROLE   = local.database_role
    SPEELY_DATABASE_NAME   = local.database_ledger
    SPEELY_DATABASE_SCHEMA = local.database_schema
  } : "${key}=${value}"])

  database_cloud_init = templatefile("${path.module}/vm/database/cloud-init.yaml.tftpl", {
    host_environment     = local.database_host_environment
    database_environment = local.database_environment_file
    client_authentication = templatefile("${path.module}/vm/database/pg_hba.conf.tftpl", {
      database      = local.database_ledger
      role          = local.database_role
      server_subnet = google_compute_subnetwork.main.ip_cidr_range
    })
    create_ledger_script = file("${path.module}/vm/database/create-ledger.sh")
    prepare_host_script  = file("${path.module}/vm/database/prepare-database-host.sh")
    fetch_secrets_script = file("${path.module}/vm/fetch-secrets.sh")
  })
}

resource "google_compute_disk" "database" {
  name = local.database_data_device_name
  type = "pd-standard"
  zone = local.zone
  size = var.database_disk_size_gb

  # The Postgres ledger lives here; destroying it destroys every user's data.
  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.enabled]
}

# A fixed private address, so the app's connection string survives a VM replacement.
resource "google_compute_address" "database" {
  name         = local.database_name
  region       = var.region
  subnetwork   = google_compute_subnetwork.main.id
  address_type = "INTERNAL"
}

resource "google_service_account" "database" {
  account_id   = local.database_name
  display_name = "Speely database VM"
  description  = "Reads the database password and writes logs and metrics. Nothing else."

  depends_on = [google_project_service.enabled]
}

resource "google_secret_manager_secret_iam_member" "database_reads_password" {
  secret_id = google_secret_manager_secret.database_password.id
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.database.member
}

resource "google_project_iam_member" "database_telemetry" {
  for_each = toset(["roles/logging.logWriter", "roles/monitoring.metricWriter"])

  project = var.project_id
  role    = each.value
  member  = google_service_account.database.member

  depends_on = [google_project_service.enabled]
}

resource "google_compute_instance" "database" {
  name         = local.database_name
  machine_type = var.database_machine_type
  zone         = local.zone
  tags         = [local.database_name]

  boot_disk {
    initialize_params {
      # The family, not a resolved image: a new cos-stable release must not replace the VM.
      image = "cos-cloud/cos-stable"
      type  = "pd-standard"
      size  = 10
    }
  }

  attached_disk {
    source      = google_compute_disk.database.id
    device_name = local.database_data_device_name
  }

  network_interface {
    subnetwork = google_compute_subnetwork.main.id
    network_ip = google_compute_address.database.address
  }

  service_account {
    email  = google_service_account.database.email
    scopes = ["cloud-platform"]
  }

  shielded_instance_config {
    enable_secure_boot          = true
    enable_vtpm                 = true
    enable_integrity_monitoring = true
  }

  metadata = {
    user-data              = local.database_cloud_init
    enable-oslogin         = "TRUE"
    block-project-ssh-keys = "TRUE"
    google-logging-enabled = "true"
    cos-update-strategy    = "update_enabled"
  }

  allow_stopping_for_update = true

  depends_on = [
    google_secret_manager_secret_iam_member.database_reads_password,
    google_project_iam_member.database_telemetry,
  ]
}

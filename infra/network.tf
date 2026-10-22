resource "google_compute_network" "main" {
  name                    = local.name
  auto_create_subnetworks = false

  depends_on = [google_project_service.enabled]
}

resource "google_compute_subnetwork" "main" {
  name          = "${local.name}-${var.region}"
  network       = google_compute_network.main.id
  region        = var.region
  ip_cidr_range = "10.10.0.0/24"

  # Artifact Registry, Secret Manager, Cloud Storage and logging without an external IP.
  private_ip_google_access = true
}

# Egress for VMs without an external IP: Jev (api.typesafe.ai), Resend, COS updates, and the
# collector and Postgres images from Docker Hub (pulled only when the pinned digest is not cached).
resource "google_compute_router" "main" {
  name    = "${local.name}-${var.region}"
  region  = var.region
  network = google_compute_network.main.id
}

# No log_config: NAT logging stays off, so no connection record is written.
resource "google_compute_router_nat" "main" {
  name                               = "${local.name}-${var.region}"
  router                             = google_compute_router.main.name
  region                             = var.region
  nat_ip_allocate_option             = "AUTO_ONLY"
  source_subnetwork_ip_ranges_to_nat = "ALL_SUBNETWORKS_ALL_IP_RANGES"
}

# The load balancer's front ends and health checks are the only clients of the server port.
resource "google_compute_firewall" "load_balancer" {
  name          = "${local.name}-allow-load-balancer"
  network       = google_compute_network.main.id
  direction     = "INGRESS"
  source_ranges = local.google_front_end_ranges
  target_tags   = [local.name]

  allow {
    protocol = "tcp"
    ports    = [tostring(local.server_port)]
  }
}

# SSH only through Identity-Aware Proxy TCP forwarding; the VM has no public SSH.
resource "google_compute_firewall" "iap_ssh" {
  name          = "${local.name}-allow-iap-ssh"
  network       = google_compute_network.main.id
  direction     = "INGRESS"
  source_ranges = ["35.235.240.0/20"]
  target_tags   = [local.name, local.database_name]

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}

# Postgres takes connections from the app VM only, over the private network.
resource "google_compute_firewall" "server_to_database" {
  name        = "${local.name}-allow-server-to-database"
  network     = google_compute_network.main.id
  direction   = "INGRESS"
  source_tags = [local.name]
  target_tags = [local.database_name]

  allow {
    protocol = "tcp"
    ports    = [tostring(local.database_port)]
  }
}

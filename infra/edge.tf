# Global external Application Load Balancer: TLS ends here, Cloud CDN serves the hashed build
# files, and every other path reaches the server with CDN off.

locals {
  # The one place the backend group is named; a managed instance group replaces it here.
  server_backend_group = google_compute_instance_group.server.id

  # Covers the 640 MB model download on a slow link: for HTTP the backend timeout bounds the
  # whole response, not the first byte. Jev calls are bounded far lower inside the server.
  dynamic_response_timeout_seconds = 1800

  # Every request: client IP, method, URL with query, status, latency, user agent, referer and
  # trace ID; no other headers, no bodies. No route carries a secret in its path or query.
  load_balancer_log_sample_rate = 1.0
}

resource "google_compute_instance_group" "server" {
  name      = local.name
  zone      = local.zone
  instances = [google_compute_instance.server.self_link]

  named_port {
    name = "http"
    port = local.server_port
  }
}

resource "google_compute_global_address" "edge" {
  name       = "${local.name}-edge"
  ip_version = "IPV4"

  depends_on = [google_project_service.enabled]
}

resource "google_compute_health_check" "server" {
  name                = "${local.name}-health"
  check_interval_sec  = 10
  timeout_sec         = 5
  healthy_threshold   = 2
  unhealthy_threshold = 3

  http_health_check {
    port         = local.server_port
    request_path = "/api/health"
  }

  log_config {
    enable = false
  }

  depends_on = [google_project_service.enabled]
}

# API, model downloads, app links and pages: never cached at the edge (no CDN on this service).
resource "google_compute_backend_service" "dynamic" {
  name                  = "${local.name}-dynamic"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  protocol              = "HTTP"
  port_name             = "http"
  timeout_sec           = local.dynamic_response_timeout_seconds
  health_checks         = [google_compute_health_check.server.id]
  security_policy       = var.cloud_armor_policy
  enable_cdn            = false

  backend {
    group           = local.server_backend_group
    balancing_mode  = "UTILIZATION"
    capacity_scaler = 1
  }

  log_config {
    enable      = true
    sample_rate = local.load_balancer_log_sample_rate
  }
}

# Only /assets/* is routed here. USE_ORIGIN_HEADERS caches nothing the server does not mark
# public, and the server marks only content-hashed build files (server/static-web.ts).
resource "google_compute_backend_service" "hashed_assets" {
  name                  = "${local.name}-hashed-assets"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  protocol              = "HTTP"
  port_name             = "http"
  health_checks         = [google_compute_health_check.server.id]
  security_policy       = var.cloud_armor_policy
  enable_cdn            = true
  compression_mode      = "AUTOMATIC"

  cdn_policy {
    cache_mode       = "USE_ORIGIN_HEADERS"
    negative_caching = false

    cache_key_policy {
      include_host         = true
      include_protocol     = true
      include_query_string = false
    }
  }

  backend {
    group           = local.server_backend_group
    balancing_mode  = "UTILIZATION"
    capacity_scaler = 1
  }

  log_config {
    enable      = true
    sample_rate = local.load_balancer_log_sample_rate
  }
}

resource "google_compute_url_map" "https" {
  name            = "${local.name}-https"
  default_service = google_compute_backend_service.dynamic.id

  host_rule {
    hosts        = [var.domain]
    path_matcher = "app"
  }

  path_matcher {
    name            = "app"
    default_service = google_compute_backend_service.dynamic.id

    path_rule {
      paths   = ["/assets/*"]
      service = google_compute_backend_service.hashed_assets.id
    }
  }
}

resource "google_compute_url_map" "http_redirect" {
  name = "${local.name}-http-redirect"

  default_url_redirect {
    https_redirect         = true
    redirect_response_code = "MOVED_PERMANENTLY_DEFAULT"
    strip_query            = false
  }
}

# The DNS authorization lets the certificate provision before the apex A record moves here.
resource "google_certificate_manager_dns_authorization" "apex" {
  name   = "${local.name}-apex"
  domain = var.domain

  depends_on = [google_project_service.enabled]
}

resource "google_dns_record_set" "certificate_authorization" {
  managed_zone = google_dns_managed_zone.main.name
  name         = google_certificate_manager_dns_authorization.apex.dns_resource_record[0].name
  type         = google_certificate_manager_dns_authorization.apex.dns_resource_record[0].type
  ttl          = 300
  rrdatas      = [google_certificate_manager_dns_authorization.apex.dns_resource_record[0].data]
}

resource "google_certificate_manager_certificate" "apex" {
  name = "${local.name}-apex"

  managed {
    domains            = [var.domain]
    dns_authorizations = [google_certificate_manager_dns_authorization.apex.id]
  }
}

resource "google_certificate_manager_certificate_map" "edge" {
  name = "${local.name}-edge"

  depends_on = [google_project_service.enabled]
}

resource "google_certificate_manager_certificate_map_entry" "apex" {
  name         = "${local.name}-apex"
  map          = google_certificate_manager_certificate_map.edge.name
  hostname     = var.domain
  certificates = [google_certificate_manager_certificate.apex.id]
}

resource "google_compute_ssl_policy" "edge" {
  name            = "${local.name}-edge"
  profile         = "MODERN"
  min_tls_version = "TLS_1_2"

  depends_on = [google_project_service.enabled]
}

resource "google_compute_target_https_proxy" "edge" {
  name            = "${local.name}-https"
  url_map         = google_compute_url_map.https.id
  certificate_map = "//certificatemanager.googleapis.com/${google_certificate_manager_certificate_map.edge.id}"
  ssl_policy      = google_compute_ssl_policy.edge.id
}

resource "google_compute_target_http_proxy" "redirect" {
  name    = "${local.name}-http-redirect"
  url_map = google_compute_url_map.http_redirect.id
}

resource "google_compute_global_forwarding_rule" "https" {
  name                  = "${local.name}-https"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  ip_protocol           = "TCP"
  ip_address            = google_compute_global_address.edge.id
  port_range            = "443"
  target                = google_compute_target_https_proxy.edge.id
}

resource "google_compute_global_forwarding_rule" "http_redirect" {
  name                  = "${local.name}-http-redirect"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  ip_protocol           = "TCP"
  ip_address            = google_compute_global_address.edge.id
  port_range            = "80"
  target                = google_compute_target_http_proxy.redirect.id
}

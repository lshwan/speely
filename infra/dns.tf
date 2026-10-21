resource "google_dns_managed_zone" "main" {
  name        = local.name
  dns_name    = "${var.domain}."
  description = "Public zone for ${var.domain}"

  depends_on = [google_project_service.enabled]
}

resource "google_dns_record_set" "apex" {
  managed_zone = google_dns_managed_zone.main.name
  name         = google_dns_managed_zone.main.dns_name
  type         = "A"
  ttl          = 300
  rrdatas      = [local.apex_on_load_balancer ? google_compute_global_address.edge.address : one(google_compute_address.web[*].address)]
}

locals {
  resend_records_name = "${var.resend_records_subdomain}.${google_dns_managed_zone.main.dns_name}"

  # TXT strings longer than 255 characters (DKIM keys) must be split into quoted chunks.
  resend_dkim_rrdata = join(" ", [for chunk in regexall(".{1,255}", var.resend_dkim_public_key) : "\"${chunk}\""])
}

resource "google_dns_record_set" "resend_dkim" {
  count = var.resend_dkim_public_key == "" ? 0 : 1

  managed_zone = google_dns_managed_zone.main.name
  name         = "resend._domainkey.${google_dns_managed_zone.main.dns_name}"
  type         = "TXT"
  ttl          = 3600
  rrdatas      = [local.resend_dkim_rrdata]
}

resource "google_dns_record_set" "resend_spf" {
  count = var.resend_spf_value == "" ? 0 : 1

  managed_zone = google_dns_managed_zone.main.name
  name         = local.resend_records_name
  type         = "TXT"
  ttl          = 3600
  rrdatas      = ["\"${var.resend_spf_value}\""]
}

resource "google_dns_record_set" "resend_bounce" {
  count = var.resend_bounce_mx_value == "" ? 0 : 1

  managed_zone = google_dns_managed_zone.main.name
  name         = local.resend_records_name
  type         = "MX"
  ttl          = 3600
  rrdatas      = [endswith(var.resend_bounce_mx_value, ".") ? var.resend_bounce_mx_value : "${var.resend_bounce_mx_value}."]
}

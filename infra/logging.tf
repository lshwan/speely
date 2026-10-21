locals {
  jev_categorization_filter = "logName=\"projects/${var.project_id}/logs/cos_containers\" AND jsonPayload.logStream=\"jev-categorization\""
}

# Anonymous categorization entries live apart from the request logs, so their retention and
# access are set on their own and never widen what _Default holds.
resource "google_logging_project_bucket_config" "jev_categorization" {
  project        = var.project_id
  location       = var.region
  bucket_id      = "jev-categorization"
  retention_days = var.jev_categorization_retention_days
  description    = "Anonymous Jev categorization log: merchant names as sent, suggested and final categories, Seoul day. No account, ledger or trace ids."

  depends_on = [google_project_service.enabled]
}

resource "google_logging_project_sink" "jev_categorization" {
  name        = "jev-categorization"
  destination = "logging.googleapis.com/${google_logging_project_bucket_config.jev_categorization.id}"
  filter      = local.jev_categorization_filter

  unique_writer_identity = true
}

resource "google_logging_project_exclusion" "jev_categorization_from_default" {
  name        = "jev-categorization-from-default"
  description = "Keep the anonymous categorization log out of the _Default bucket."
  filter      = local.jev_categorization_filter
}

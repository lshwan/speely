output "name_servers" {
  description = "Set these as the domain's nameservers at the registrar."
  value       = google_dns_managed_zone.main.name_servers
}

output "load_balancer_ip" {
  description = "The load balancer's global IPv4 address, which the apex A record points at."
  value       = google_compute_global_address.edge.address
}

output "instance_name" {
  value = google_compute_instance.server.name
}

output "instance_zone" {
  value = google_compute_instance.server.zone
}

output "database_instance_name" {
  value = google_compute_instance.database.name
}

output "database_address" {
  description = "Private address the app VM connects to Postgres on."
  value       = "${google_compute_address.database.address}:${local.database_port}"
}

output "server_image" {
  description = "Image repository; deploys push <image>:<git sha> and move the production tag."
  value       = local.server_image
}

output "release_tag" {
  value = local.release_tag
}

output "backup_bucket" {
  value = google_storage_bucket.backups.name
}

output "secret_ids" {
  description = "Secret Manager slots to fill with gcloud secrets versions add."
  value = [
    google_secret_manager_secret.typesafe_api_key.secret_id,
    google_secret_manager_secret.resend_api_key.secret_id,
    google_secret_manager_secret.backup_key.secret_id,
    google_secret_manager_secret.database_password.secret_id,
  ]
}

output "github_workload_identity_provider" {
  description = "For google-github-actions/auth when enable_github_deploy is true."
  value       = var.enable_github_deploy ? google_iam_workload_identity_pool_provider.github[0].name : null
}

output "github_deploy_service_account" {
  value = var.enable_github_deploy ? google_service_account.deploy[0].email : null
}

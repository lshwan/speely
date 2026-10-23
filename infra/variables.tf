variable "project_id" {
  description = "GCP project that holds every production resource."
  type        = string
  default     = "speely"
}

variable "region" {
  description = "Region for the VM, Cloud NAT, Artifact Registry and the backup bucket."
  type        = string
  default     = "asia-northeast3"
}

variable "domain" {
  description = "The apex domain the app is served on. The only place the domain is set."
  type        = string
  default     = "speely.app"

  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+[a-z]{2,}$", var.domain))
    error_message = "Use a lowercase apex domain such as speely.app, without scheme or trailing dot."
  }
}

variable "billing_account_id" {
  description = "Billing account that pays for the project (XXXXXX-XXXXXX-XXXXXX); used only for the budget."
  type        = string
}

variable "monthly_budget_amount" {
  description = "Monthly budget in whole units of budget_currency. Above the ~69,800 KRW expected spend (app and database e2-micros behind the load balancer, VAT included) so the 100% alert means overspend, not a normal month."
  type        = number
  default     = 80000
}

variable "budget_currency" {
  description = "Currency of the budget; must match the billing account's currency."
  type        = string
  default     = "KRW"
}

variable "machine_type" {
  description = "VM machine type. e2-micro (1 GB) runs production; e2-small (2 GB) doubles the VM cost."
  type        = string
  default     = "e2-micro"
}

variable "database_machine_type" {
  description = "Machine type of the Postgres VM (database.tf). e2-micro (1 GB) holds the ledger with room to spare."
  type        = string
  default     = "e2-micro"
}

variable "database_disk_size_gb" {
  description = "Persistent disk for the Postgres data directory."
  type        = number
  default     = 10
}

variable "ledger_database" {
  description = "Where the server and the nightly backup open the ledger: sqlite (the file on the app VM's disk) or postgres (the database VM). Changing it changes user-data, so the app VM reboots; see infra/README.md for the cutover and rollback."
  type        = string
  default     = "sqlite"

  validation {
    condition     = contains(["sqlite", "postgres"], var.ledger_database)
    error_message = "ledger_database must be sqlite or postgres."
  }
}

variable "database_max_connections" {
  description = "Postgres max_connections: the server pool, plus room for the nightly backup copy, the cutover copy and an operator psql session."
  type        = number
  default     = 30
}

variable "cloud_armor_policy" {
  description = "Name or self link of an existing Cloud Armor backend security policy, attached to both load balancer backend services. Null attaches none."
  type        = string
  default     = null
}

variable "data_disk_size_gb" {
  description = "Persistent disk for the SQLite ledger, local backups and model files."
  type        = number
  default     = 10
}

variable "mail_sender_name" {
  description = "Display name of the transactional mail sender; the address is noreply@<domain>."
  type        = string
  default     = "Speely"
}

variable "mail_sender_address" {
  description = "Sender address of transactional mail. Empty sends from noreply@<domain>; staging sends from the speely.app domain verified in Resend, since its own subdomain is not."
  type        = string
  default     = ""
}

variable "model_monthly_bytes" {
  description = "SPEELY_MODEL_MONTHLY_BYTES: server-wide monthly byte budget for on-device model downloads (each full download is ~640 MB of egress)."
  type        = number
  default     = 8589934592
}

variable "model_user_monthly_bytes" {
  description = "SPEELY_MODEL_USER_MONTHLY_BYTES: per-account monthly byte budget for model downloads."
  type        = number
  default     = 2147483648
}

variable "backup_retention_days" {
  description = "Days a backup is kept in the bucket; matches the 7-day policy in docs/features/backup-recovery.md."
  type        = number
  default     = 7
}

variable "resend_dkim_public_key" {
  description = "Value of Resend's DKIM TXT record for resend._domainkey (starts with p=), as Resend shows it for the domain. A public key, not a secret. Empty creates no record."
  type        = string
  default     = "p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDk/seR28A/HbH2U4i2HSRzsP3CeUaGDLddmRE5JRv5tVx/pgvOVCDp72nytQUtZtXge+ceRJlgJVo/mmKGrKZ2doDCFBKBGQGzFV8B39JFBgsnLQQGaL/Vz7XeQyae4xigrTfFnHyxYUi8EHj7UJmFrzb4kGaylED/EPVEsCHTvQIDAQAB"
}

variable "resend_cname_records" {
  description = "Resend's sending CNAME records as { subdomain = target }, as Resend shows them for the domain (Tokyo region)."
  type        = map(string)
  default = {
    send  = "send.forge.rmta.net"
    rsend = "rsend-apne1.forge.rmta.net"
  }

  validation {
    condition     = alltrue([for subdomain, target in var.resend_cname_records : can(regex("^[a-z0-9-]+$", subdomain)) && target != ""])
    error_message = "Each key must be a single DNS label (the host Resend shows, such as send) and each target must be non-empty."
  }
}

variable "alert_email" {
  description = "Optional address for uptime and server-error alerts. A personal address, so it is set outside Git (infra/README.md). Budget alerts always go to the billing account's admins."
  type        = string
  default     = ""
}

variable "enable_github_deploy" {
  description = "Create Workload Identity Federation and a deploy service account for keyless GitHub Actions deploys."
  type        = bool
  default     = false
}

variable "github_repository" {
  description = "GitHub repository (owner/name) allowed to deploy when enable_github_deploy is true."
  type        = string
  default     = ""
}

variable "github_deploy_ref" {
  description = "Git ref allowed to deploy when enable_github_deploy is true."
  type        = string
  default     = "refs/heads/main"
}

variable "android_app_link_fingerprints" {
  description = "SPEELY_ANDROID_CERT_FINGERPRINTS: SHA-256 fingerprints (AB:CD:… form) of the Android signing certificates whose app may open mail links. Add the release key once it exists; the debug key covers a debug build made with SPEELY_PUBLIC_WEB_ORIGIN=https://<domain>. Empty serves no assetlinks.json."
  type        = list(string)
  default     = []
}

variable "ios_app_link_app_ids" {
  description = "SPEELY_IOS_APP_IDS: <TeamID>.app.speely.diary entries allowed to open mail links. Empty serves no apple-app-site-association."
  type        = list(string)
  default     = []
}

variable "server_log_level" {
  description = "SPEELY_LOG_LEVEL for the server's structured logs (fatal, error, warn, info, debug, trace, silent). info logs every request and business event."
  type        = string
  default     = "info"

  validation {
    condition     = contains(["fatal", "error", "warn", "info", "debug", "trace", "silent"], var.server_log_level)
    error_message = "server_log_level must be one of fatal, error, warn, info, debug, trace, silent."
  }
}

variable "trace_sample_ratio" {
  description = "SPEELY_TRACE_SAMPLE_RATIO: share of requests whose spans go to Cloud Trace (0 to 1). Logs always carry the trace id."
  type        = number
  default     = 1

  validation {
    condition     = var.trace_sample_ratio >= 0 && var.trace_sample_ratio <= 1
    error_message = "trace_sample_ratio must be between 0 and 1."
  }
}

variable "server_error_alert_threshold" {
  description = "Alert when the server writes more than this many ERROR log lines (5xx responses and unhandled errors) in 5 minutes."
  type        = number
  default     = 0
}

variable "jev_categorization_retention_days" {
  description = "Days the anonymous Jev categorization log (merchant names, suggested and final categories, no account link) is kept in its own bucket."
  type        = number
  default     = 90

  validation {
    condition     = var.jev_categorization_retention_days >= 1 && var.jev_categorization_retention_days <= 90
    error_message = "jev_categorization_retention_days must be between 1 and 90: the categorization disclosure promises at most 90 days."
  }
}

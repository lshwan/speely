variable "project_id" {
  description = "GCP project that holds every production resource."
  type        = string
}

variable "region" {
  description = "Region for the VM, static IP, Artifact Registry and the backup bucket."
  type        = string
  default     = "asia-northeast3"
}

variable "domain" {
  description = "The apex domain the app is served on (for example speely.app). The only place the domain is set."
  type        = string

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
  description = "Monthly budget in whole units of budget_currency. Above the ~35,500 KRW expected spend so the 100% alert means overspend, not a normal month."
  type        = number
  default     = 40000
}

variable "budget_currency" {
  description = "Currency of the budget; must match the billing account's currency."
  type        = string
  default     = "KRW"
}

variable "machine_type" {
  description = "VM machine type. e2-small (2 GB) by default; e2-micro (1 GB) roughly halves the VM cost."
  type        = string
  default     = "e2-small"
}

variable "data_disk_size_gb" {
  description = "Persistent disk for the SQLite ledger, local backups, model files and TLS certificates."
  type        = number
  default     = 10
}

variable "network_tier" {
  description = "Network tier of the static IP and VM interface (PREMIUM or STANDARD)."
  type        = string
  default     = "PREMIUM"

  validation {
    condition     = contains(["PREMIUM", "STANDARD"], var.network_tier)
    error_message = "network_tier must be PREMIUM or STANDARD."
  }
}

variable "mail_sender_name" {
  description = "Display name of the transactional mail sender; the address is noreply@<domain>."
  type        = string
  default     = "Speely"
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

variable "resend_records_subdomain" {
  description = "Subdomain Resend uses for its SPF and bounce records (Resend shows it as the MX/TXT host, usually \"send\")."
  type        = string
  default     = "send"
}

variable "resend_dkim_public_key" {
  description = "Value of Resend's DKIM TXT record for resend._domainkey (starts with p=). Empty until the domain is added in Resend."
  type        = string
  default     = ""
}

variable "resend_spf_value" {
  description = "Value of Resend's SPF TXT record on the records subdomain (v=spf1 ...). Empty until supplied."
  type        = string
  default     = ""
}

variable "resend_bounce_mx_value" {
  description = "Resend's MX record on the records subdomain, as \"<priority> <host>\" (for example \"10 feedback-smtp.<region>.amazonses.com\"). Empty until supplied."
  type        = string
  default     = ""
}

variable "alert_email" {
  description = "Optional address for uptime-failure alerts. Budget alerts always go to the billing account's admins."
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

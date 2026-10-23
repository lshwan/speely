# The only settings staging sets apart from the production defaults in variables.tf, each named in
# docs/process/environments.md. project_id, billing_account_id, ledger_database and the optional
# alert_email come from infra/scripts/staging/common.sh.

domain = "staging.speely.app"

# The staging sender: Resend has verified speely.app, not the staging subdomain.
mail_sender_name    = "Speely Staging"
mail_sender_address = "staging@speely.app"

# Resend's DKIM key and sending CNAMEs verify speely.app, which the staging sender uses; under
# staging.speely.app they would verify nothing.
resend_dkim_public_key = ""
resend_cname_records   = {}

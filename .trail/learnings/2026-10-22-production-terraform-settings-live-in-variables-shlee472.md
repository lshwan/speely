---
title: Production Terraform settings live in variables.tf defaults
author: Shlee472
date: 2026-10-22
branch: lshwan/infra-settings
cost: { minutes: 9, tokens: 115887 }
touches:
  - infra/.gitignore
  - infra/README.md
  - infra/compute.tf
  - infra/dns.tf
  - infra/locals.tf
  - infra/network.tf
  - infra/outputs.tf
  - infra/scripts/bootstrap-state.sh
  - infra/terraform.tfvars.example
  - infra/variables.tf
---

## Decided
- infra/variables.tf defaults are the source of truth for every non-secret production setting (project, domain, e2-micro, 60000 KRW budget, Resend DKIM TXT and send/rsend CNAMEs). terraform.tfvars holds only billing_account_id and alert_email (a personal address); API keys live in Secret Manager. The state bucket (speely-tfstate) is committed in versions.tf, so no backend.hcl.
- The one-time edge cutover switches (edge_cutover_stage, network_tier, VM public IP and firewall, Caddyfile, Caddy unit) were removed once production was at load_balancer_only.

## Tried and ruled out
- Dropping CADDY_IMAGE / PUBLIC_WEB_PORTS from host.env and prepare-host.sh: it changes user-data, which is an in-place metadata update, so the plan stops being a no-op. They stay empty until the next change that touches user-data anyway.

## Watch out
- Before removing a template branch, check that the cloud-init render stays byte-identical. Compare old and new templatefile() output in a scratch module with no provider.
- Live production values can be read safely with gcloud dns record-sets list, compute instances describe (user-data) and the monitoring notificationChannels API. Read them before you trust a brief's list of tfvars values: this one left out the DKIM key and alert_email.

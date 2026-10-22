---
title: "Resend DNS: send/rsend CNAMEs replace send TXT+MX"
author: Shlee472
date: 2026-10-22
branch: lshwan/resend-dns
cost: { minutes: 23, tokens: 82104 }
touches:
  - infra/README.md
  - infra/dns.tf
  - infra/terraform.tfvars.example
  - infra/variables.tf
---

## Decided
Resend (Tokyo) wants CNAMEs `send` → send.forge.rmta.net and `rsend` → rsend-apne1.forge.rmta.net; the SPF TXT and bounce MX live on those targets. infra/dns.tf provisions them from `resend_cname_records` (map label → target). The DKIM TXT at resend._domainkey is unchanged.

## Tried and ruled out
Keeping the SPF TXT + MX at `send` next to the CNAME: a CNAME cannot share a name with other records, and Cloud DNS rejects it.

## Watch out
When replacing records at a name with a CNAME, a single apply does not order destroy before create. Apply with `-target` on the removed resource addresses first (Terraform plans only their destroy), then run a full apply. `send` has no records between the two applies.

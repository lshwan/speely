---
title: "GCP production infra: COS VM, Caddy, backups"
author: Shlee472
date: 2026-10-20
branch: lshwan/infra-gcp
cost: { minutes: 30, tokens: 148148 }
touches:
  - ".dockerignore"
  - Dockerfile
  - infra/.gitignore
  - infra/.terraform.lock.hcl
  - infra/README.md
  - infra/apis.tf
  - infra/backups.tf
  - infra/compute.tf
  - infra/dns.tf
  - infra/github.tf
---

## Decided
- Production runs on one COS VM (infra/, Terraform). Caddy and the server run as host-network containers, because the server binds 127.0.0.1. Units and scripts are rewritten by cloud-init on every boot, since COS resets /etc.
- Behind Caddy the server needs SPEELY_TRUST_PROXY=127.0.0.1. Without it every client looks like 127.0.0.1 and all users share one per-IP rate-limit bucket.
- SPEELY_MAIL_FROM accepts `Name <address>`.
- Secrets are fetched with curl from the metadata token and Secret Manager into /run, with mode 0600. backup-key goes only to the backup job.
- Backups run backup-retention.ts rotate inside the server image. Only files from the last 25h are uploaded, with ifGenerationMatch=0, so the runtime SA needs only objectCreator. The bucket deletes objects after 7 days, with soft delete set to 0.

## Tried and ruled out
- Plain `npm ci` in the Docker build fails, because @cantoo/capacitor-llama's postinstall downloads Android JNI zips and needs unzip. The build uses --ignore-scripts; the web build needs no native patches.
- Driving rate-limit tests through /api/auth/login: password hashing makes 20+ logins time out. Use the recovery-request route (3/min) instead.

## Watch out
- e2-small on demand in Seoul plus the static IP plus 10% VAT comes to about 35.5k KRW/month, over the 30k budget. e2-micro or a 1-year commitment fits. That is the user's choice.
- Each 640 MB model download costs about 110 KRW of egress. SPEELY_MODEL_MONTHLY_BYTES defaults to 8 GiB in infra.
- Changes to user-data only take effect after a VM reboot.

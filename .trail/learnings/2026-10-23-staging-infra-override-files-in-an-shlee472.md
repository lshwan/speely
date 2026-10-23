---
title: "Staging infra: override files in an assembled copy"
author: Shlee472
date: 2026-10-23
branch: lshwan/staging-infra
cost: { minutes: 36, tokens: 575864 }
touches:
  - docs/process/environments.md
  - infra/README.md
  - infra/scripts/staging.sh
  - infra/scripts/staging/common.sh
  - infra/scripts/staging/cutover.sh
  - infra/scripts/staging/steps.sh
  - infra/scripts/staging/up.sh
  - package.json
  - scripts/operations/restore-drill/verify-restore.ts
---

## Decided
- Staging (speely-staging) reuses infra/*.tf unchanged. infra/scripts/staging/common.sh copies infra/*.tf, infra/vm/, the lock file and infra/staging/*.tf into the ignored .cache/staging-infra/config/ and runs Terraform there. infra/staging/staging_override.tf swaps in a local backend and lifts prevent_destroy / adds force_destroy only in that copy; production keeps its GCS backend and guards.
- staging.speely.app is delegated by one NS record in production's zone (added by up, removed by down); staging's own zone holds the Terraform-managed A and certificate records.
- The release candidate is copied by digest with `docker buildx imagetools create` and the digest is compared after the copy.

## Tried and ruled out
- Override files cannot declare new variables ("Missing base variable declaration to override"); a staging-only knob needs a no-op production variable (mail_sender_address defaults to "").
- Self-signed cert + host override, and a synthetic-Jev image overlay: rejected, staging must use production's real third parties and image.

## Watch out
- macOS /bin/bash is 3.2: no `shopt -s inherit_errexit`, and errexit is off inside an `if` or `||`. A subshell inherits `set +e` too, so `set +e; (step); status=$?` runs the step WITHOUT errexit; write `set +e; ( set -e; step ); status=$?; set -e`.
- Never leave a *_override.tf in infra/ — Terraform would merge it into production; the assembly refuses to run if one exists.
- Export CLOUDSDK_CORE_PROJECT=speely-staging; the operator's gcloud default project is production.

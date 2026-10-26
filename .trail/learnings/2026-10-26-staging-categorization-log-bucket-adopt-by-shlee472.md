---
title: "Staging categorization log bucket: adopt by apply, never import"
author: Shlee472
date: 2026-10-26
branch: lshwan/staging-log-bucket-adopt
cost: { minutes: 7, tokens: 99667 }
touches:
  - infra/scripts/staging/up.sh
  - tests/tooling/staging-up-reuse.test.ts
  - infra/logging.tf
---

## Decided
- infra/scripts/staging/up.sh does not `terraform import` the `jev-categorization` log bucket. It undeletes a DELETE_REQUESTED bucket and leaves it to apply: google provider 8.7's create for `google_logging_project_bucket_config` (AcquireOrCreate) GETs the bucket and adopts an existing one via Update.
- A staging state entry an earlier import left with `project = "projects/<id>"` is dropped with `state rm` (staging local state only) so apply re-adopts it.
- infra/logging.tf stays as is (`project = var.project_id`). Production's state was made by apply and holds the bare id ("speely"). A read-only targeted production plan showed no changes.

## Tried and ruled out
- `project = "projects/${var.project_id}"` in logging.tf: production's plan would force a replacement.
- `ignore_changes = [project]`: hides the mismatch in shared config without fixing what causes it.
- Another import-id form: the bucket importer's regex always stores `parts[1]/parts[2]`, so the result is always `projects/<id>`.

## Watch out
- The bucket importer is hand-written (resource_logging_bucket_config.go). The other kept resources (DNS zone, cert DNS authorization, record set, certificate/map/entry, registry, secrets) use MMv1 `ParseImportId` with `(?P<project>…)` and store the bare id, so importing them is safe.
- Destroying the bucket puts it in DELETE_REQUESTED for 7 days. Until it is undeleted, creating it again fails with "Buckets must be in an ACTIVE state".
- A read-only production plan needs a fresh GOOGLE_OAUTH_ACCESS_TOKEN (`gcloud auth print-access-token`) for the GCS backend. Run it in a scratch copy with `-lock=false`.

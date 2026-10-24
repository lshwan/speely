---
title: "Staging upgrade rehearsal: seeding through the previous release"
author: Shlee472
date: 2026-10-24
branch: lshwan/upgrade-rehearsal
cost: { minutes: 18, tokens: 290765 }
touches:
  - docs/process/environments.md
  - infra/README.md
  - infra/scripts/staging.sh
  - infra/scripts/staging/common.sh
  - infra/scripts/staging/steps.sh
  - infra/scripts/staging/up.sh
  - infra/scripts/staging/upgrade.sh
  - playwright.acceptance-phone.config.ts
  - playwright.acceptance.config.ts
  - scripts/operations/staging/snapshot-upgrade-seed.ts
---

## Decided
- "The previous release" = production's `production`-tag image (digest read read-only from asia-northeast3-docker.pkg.dev/speely/speely/server) and the commit its SPEELY_RELEASE env records, read with `docker buildx imagetools inspect --format '{{json .Image}}'` (an index with attestations nests the config under "linux/amd64"). The commit must be an ancestor of HEAD.
- Up copies the previous image to staging's release tag; the switch step moves the tag to the candidate and restarts the server inside a planned outage, as deploy.sh does.
- The seed reuses acceptance cases run with SPEELY_ACCEPTANCE_KEEP_ACCOUNTS (accounts appended to a JSONL file instead of deleted). Survival = each kept account's API views (/api/me minus csrf, email verification, per-ledger transactions/rules/members/categories/dashboards) deep-contained after the switch; fields and rows may be added, never lost or changed.
- SPEELY_ACCEPTANCE_RUN_LABEL gives each labelled run its own JSON report, so seed runs do not overwrite the acceptance reports.
- The old APK is built from `git archive <commit>` under .cache/staging-infra/previous-release/<commit>/ with that commit's own native-debug.ts and Gradle.

## Tried and ruled out
- A dedicated seed spec with its own UI code: duplicates the scenario helpers; the tagged cases already cover each stored table.
- Parsing the old server's /api/me with the candidate's accountSummarySchema: it strips or rejects fields the other version has; parse loosely.

## Watch out
- provision must read the LAST server.started of the boot (the first one is the previous release's).
- The candidate's acceptance cases drive the previous release's UI; a UI change between releases fails the seed and needs the case list in infra/scripts/staging/upgrade.sh adjusted.
- Native Android prep rebuilds the patched JNI libraries unless the copied .cache/native-android-ready verifies against the old commit's inputs: the old build can take much longer than ~6 min.
- Device-only data (encrypted drafts, offline outbox) is not yet carried across the upgrade.

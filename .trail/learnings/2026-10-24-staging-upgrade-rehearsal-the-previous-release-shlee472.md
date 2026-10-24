---
title: "Staging upgrade rehearsal: the previous release drives itself"
author: Shlee472
date: 2026-10-24
branch: lshwan/upgrade-rehearsal
cost: { minutes: 7, tokens: 69948 }
touches:
  - docs/process/environments.md
  - infra/README.md
  - infra/scripts/staging/common.sh
  - infra/scripts/staging/up.sh
  - infra/scripts/staging/upgrade.sh
  - scripts/operations/staging/snapshot-upgrade-seed.ts
  - scripts/operations/staging/upgrade-seed.ts
  - scripts/operations/staging/verify-upgrade-seed.ts
  - tests/acceptance/upgrade-cases.ts
  - tests/tooling/staging-upgrade-seed.test.ts
---

## Decided
- "The previous release" = production's `production`-tag image (digest read read-only from asia-northeast3-docker.pkg.dev/speely/speely/server) and the commit its SPEELY_RELEASE env records, read with `docker buildx imagetools inspect --format '{{json .Image}}'` (an index with attestations nests the config under "linux/amd64"). The commit need only exist in the repo (fetched if missing): production is promoted from main, candidates come from dev, so it is not an ancestor of the candidate.
- Up copies the previous image to staging's release tag; the switch step moves the tag to the candidate and restarts the server inside a planned outage, as deploy.sh does; the candidate is pulled on the VM over SSH first, so the unit's ExecStartPre pull stays inside its start timeout.
- The previous commit is extracted with `git archive` to .cache/staging-infra/previous-release/<commit>/ and `npm ci`'d. Its own specs and its own tests/acceptance/upgrade-cases.ts drive its apps, so each spec matches the screens it drives; its own `acceptance:android-build` builds the old APK (native-debug.ts + Gradle only for commits older than that script).
- A previous release without upgrade-cases.ts (older than the rehearsal) is driven by the candidate's specs, and the run log says a seed failure may then be a changed screen. Refusing instead would block every release, since production only takes releases that pass staging.
- The seed cases keep their accounts (SPEELY_ACCEPTANCE_KEEP_ACCOUNTS → JSONL). Survival = each kept account's API views (/api/me minus csrf, email verification, per-ledger transactions/rules/members/categories/dashboards) read again after the switch through the sessions that read them before (a signed-out session fails); objects may gain fields, every array keeps its length (a duplicated row fails).
- previousAppCases (run after the switch) hold only phone-and-API cases ([P18]): after the switch a browser serves the candidate's web app, which the previous release's specs were not written for.
- scripts/build/previous-release-android-install.ts uninstalls the phone's app only when its built origin is staging's.

## Tried and ruled out
- The candidate's specs driving the previous release's UI: they fail on every release that changes a screen they touch.
- P01/P11 as the previous-app check: their browser half would drive the candidate's web app.
- Parsing the old server's /api/me with the candidate's accountSummarySchema: parse loosely.

## Watch out
- provision must read the LAST server.started of the boot (the first one is the previous release's).
- Native Android prep rebuilds the patched JNI libraries unless the copied .cache/native-android-ready verifies against the old commit's inputs.
- Device-only data (encrypted drafts, the offline outbox) is not carried across the upgrade; W17's pattern contributions are not seeded.

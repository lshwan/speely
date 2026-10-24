---
title: Blind exploratory session against staging
author: Shlee472
date: 2026-10-24
branch: lshwan/blind-staging
cost: { minutes: 32, tokens: 545775 }
touches:
  - docs/process/environments.md
  - docs/process/exploratory-sessions.md
  - infra/README.md
  - infra/scripts/staging.sh
  - infra/scripts/staging/blind.sh
  - infra/scripts/staging/run.sh
  - scripts/device/exploratory/adb-phone-driver.ts
  - scripts/device/exploratory/agent-launch.ts
  - scripts/device/exploratory/android-phone-setup.ts
  - scripts/device/exploratory/blind-brief.ts
---

## Decided
- The staging run's last check is `blind` (infra/scripts/staging/blind.sh → run-session.ts --target staging), after `logs`, before trace and down.
- Staging route is `built-in-origin` (no adb reverse); the phone must hold the candidate's staging APK, checked by SHA-256 against the phone step's build.
- Ledger invariants on staging come from the API through the session accounts' own sessions (ledger-api-snapshot.ts); orphan rows, alias links and stored-as-stored payloads cannot be checked there.
- Triage lives in `triage.json` beside the evidence; `check-triage.ts` gates promotion; `reports/staging-blind-session.json` points to the latest staging session. Untriaged findings print NOT promotable but don't change the exit code; any oracle hit fails the run.
- Session accounts use Resend test recipients (`delivered+…@resend.dev`); the phone daemon refuses typing other email domains in staging sessions.

## Tried and ruled out
- Reading staging's database for invariants: the brief forbids DB access to staging.

## Watch out
- staging.sh exports CLOUDSDK_CORE_PROJECT=speely-staging, so any gcloud read meant for production must pass `--project=speely` explicitly (the production watch does now).
- Accounts the agent signs up itself have no harness credentials: not watched, not deleted; they go when `down` destroys staging's disk.
- run_acceptance calls prepare_blind_session / report_blind_session_triage; shell tests that source run.sh must stub them.

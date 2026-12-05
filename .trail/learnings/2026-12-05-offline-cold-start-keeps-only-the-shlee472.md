---
title: "Offline cold start keeps only the last confirmed ids, marked until a server check settles what was recorded"
author: Shlee472
date: 2026-12-05
branch: lshwan/offline-cold-start
cost: { minutes: 161, tokens: 456691 }
id: l-d6c19a15
scope: repo
status: active
src: agent
touches:
  - app/import/useImportOutbox.ts
  - tests/e2e/offline-cold-start.spec.ts
  - app/App.tsx
  - app/offline/useLastSession.ts
  - app/import/ImportDialog.tsx
  - docs/status/beta-readiness.md
  - docs/status/mvp-plan.md
  - app/import/PendingImportRecovery.tsx
  - app/offline/last-session.ts
  - tests/client/last-session.test.ts
---

## Decided
- The account and ledger ids the server last confirmed are one sealed record in their own IndexedDB database (`speely-offline-start`), sealed under a fixed device-key owner UUID so it can be read before anyone signs in (iOS goes through the Keychain seal like the other stores). It is re-recorded on each confirmation (boot, ledger change, and live polls at most hourly), so the 7 days count from the last server confirmation, not the last restart.
- An offline start marks the record `offlineStarted`. Any later run that gets `/me` (or a 401) settles it even after a restart: same account and ledger → the normal app's import dialog resends the held request once; otherwise the entries stay in the outbox and the user is told. Sign-out, a server 401, account erasure and expiry erase the record.
- Offline entries use a hold delivery in ImportDialog: each entry is appended (own clientId) to the one held outbox request, its draft is cleared as if sent, and the resend sends all rows in one POST.

## Tried and ruled out
- Keeping ids past 7 days to settle a pending offline start: the user's policy says up to 7 days. The run where they expire uses them once (send or announce) and erases them.
- Auto-resending every pending outbox request after any confirmed boot: it would change the existing lost-response recovery flow, which stays user-driven.

## Watch out
- A network failure after this run already confirmed a session is a blip, not an offline start; the hook guards startOffline with a per-run confirmed flag.
- The remember write is async: e2e that reload right after sign-up must wait for the record (`readLastSession`) before cutting the network.
- Holding the same clientId twice made the server refuse the batch with 400, and the existing 400 path erases the queued request.

In the code: app/offline/last-session.ts, app/offline/useLastSession.ts, app/offline/OfflineEntry.tsx, app/import/ImportDialog.tsx (hold-until-session-check), app/import/useImportOutbox.ts (hold), tests/e2e/offline-cold-start.spec.ts

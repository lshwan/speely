---
title: "Offline sealed stores parse a record's owner and revision first and the rest only while unsealing"
author: Shlee472
date: 2026-12-05
branch: lshwan/sealed-offline-store
cost: { minutes: 14, tokens: 195477 }
id: l-795eaf17
scope: repo
status: active
src: agent
touches:
  - app/offline/sealed-records.ts
  - tests/e2e/offline-stored-format.spec.ts
  - app/offline/design-drafts.ts
  - app/offline/design-save-queue.ts
  - app/offline/encrypted-drafts.ts
  - app/offline/import-drafts.ts
  - app/offline/import-outbox.ts
  - app/offline/manual-drafts.ts
  - app/offline/native-outbox.ts
  - app/offline/sealed-queue.ts
---

## Decided
The encrypted drafts, import outbox and design save queue share one sealed-record store. A stored record is untrusted input: listing filters on owner and group alone, then parses the full metadata only for the caller's records. Reading one record parses only id, owner, group and revision before trying to unseal; the timestamp and sealed fields are parsed inside that try, so a damaged record reads as "unreadable" and the draft repair path can still discard it.

## Tried and ruled out
Parsing every record's full metadata up front: one damaged record from any account broke the queue listing for every account on the device, and a draft with a damaged timestamp could no longer be repaired. The old cast-based code did neither.

## Watch out
Database names, versions, record fields and the AES-GCM additional data are what existing devices hold. The format spec seals records by hand in that format; if it fails, the change would strand users' drafts and queued payments. Erasure in the account folder still opens the same databases itself.

In the code: app/offline/sealed-records.ts, app/offline/sealed-queue.ts, app/offline/encrypted-drafts.ts, tests/e2e/offline-stored-format.spec.ts

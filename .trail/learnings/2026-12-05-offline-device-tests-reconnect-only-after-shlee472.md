---
title: "Offline device tests reconnect only after the save has visibly failed, not when its held indicator appears"
author: Shlee472
date: 2026-12-05
branch: lshwan/design-race
cost: { minutes: 6, tokens: 108583 }
id: l-f8f0f0d3
scope: repo
status: active
src: agent
touches:
  - tests/device/offline.spec.ts
  - app/App.tsx
  - app/api.ts
  - app/import/ImportDialog.tsx
---

## Decided
A device test that cuts the connection, saves, and expects something to recover after reconnecting must stay offline until the app shows its own failure text for an unknown result ("저장 요청이 처리됐는지는 아직 확인할 수 없어요."), not just until the held/recovery indicator appears. The diary design save stores its request and shows the recovery region *before* sending the PUT. On the phone, "offline" is a cut relay socket (navigator.onLine stays true), so a test that reconnects at that point lets the original PUT reach the server, settle with a 200 (intended app behaviour), and leave nothing to recover after the relaunch.

## Tried and ruled out
Treating it as an app bug: a late 200 settling the queued save is correct. The fix belongs in the test.

## Watch out
The import outbox is different: its "보관된 등록 요청" region appears only after the POST has failed (catch in persist), so waiting for it is already safe. The cold-start path holds the request and never sends it while offline. Any new offline case should check which kind its indicator is.

In the code: tests/device/offline.spec.ts (design case, unknownSaveResultNotice); app/App.tsx save(); app/api.ts uncertainWriteNotice; app/import/ImportDialog.tsx persist().

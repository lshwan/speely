---
title: "A remote deletion found while signed in must forget the run's session before the erasure's refusals land"
author: Shlee472
date: 2026-12-05
branch: lshwan/remote-deletion
cost: { minutes: 7, tokens: 126596 }
id: l-5df97a01
scope: repo
status: active
src: agent
touches:
  - app/App.tsx
  - app/account/useErasingOwner.ts
  - tests/e2e/device-erasure.spec.ts
  - app/offline/useLastSession.ts
---

## Decided
- When the deletion-result check hands the signed-in account to the erasure gate, the app forgets the last session at the handoff (synchronously clears the run's "session confirmed" flag). The 401s that follow (the gate's /me re-check, ledger reloads racing the erasure) then read as no ended session, so the sign-in form mounts in sign-up mode without '로그인이 끝나 로그아웃됐어요.'.
- Root cause of the iOS testRemoteAccountDeletion failure on dev be2e596: the run flag added by the session-refusal work survived the erasure. Web e2e never caught it because the remote-deletion spec reloaded first (a reload resets the run flag, and the first refusal forgets the stored ids).

## Tried and ruled out
- Nothing else; the 401-first path (refusal before the check) already worked: the refusal forgets the session, then the signed-out check erases and the gate's /me clears the notice.

## Watch out
- Remote-deletion tests must not reload before the check finds the deletion; the open-app path is the one that differs.

In the code: app/account/useErasingOwner.ts (onHandOff), App.tsx useErasingOwner callback, app/offline/useLastSession.ts refuseSession, tests/e2e/device-erasure.spec.ts ("found by the check while signed in", "first seen as a refused request").

---
title: "A refused request ends the session everywhere, after a /me re-check, and only a server-ended session gets a notice"
author: Shlee472
date: 2026-12-05
branch: lshwan/session-expiry
cost: { minutes: 62, tokens: 388323 }
id: l-c2e12923
scope: repo
status: active
src: agent
touches:
  - app/App.tsx
  - tests/e2e/startup-reconnect.spec.ts
  - tests/e2e/account-deletion.spec.ts
  - tests/e2e/device-erasure.spec.ts
  - app/native/useCaptureSession.ts
  - app/offline/useLastSession.ts
  - domain/capture-session.ts
  - tests/domain/capture-session.test.ts
  - tests/device/accounts.spec.ts
  - tests/acceptance/phone/capture.spec.ts
---

## Decided
- Any 401 from the API (except a refused sign-in) is announced by app/api.ts; App re-checks /me and only a 401 there leaves the signed-in shell. One place, not per caller: before this, only boot and the 30 s poll ended the session, so the settings email check, ledger loads and the capture tick showed '로그인이 만료되었습니다.' over a dead shell.
- Sign-out treats a 401 from /auth/logout as already signed out.
- The '로그인이 끝나 로그아웃됐어요.' notice shows only when the device held a server-confirmed session (this run's flag, or the stored last-session ids on a relaunch). Sign-out and own account deletion forget the session first, so they stay silent.
- The capture-stopped notice is kept per capture owner and only when capture was enabled; another account signing in drops it.
- No extra notice reset on self-deletion: deletion forgets the session synchronously, and the erasure gate's own session check runs the refusal path again with nothing ended, which clears the session-ended notice. An e2e guard holds the delete response and lands a 401 to prove it.
- The capture-stopped notice ends when the erased account is the stopped one, or another account signs in.

## Tried and ruled out
- Ending the session straight from the refusal (no /me re-check): a late 401 from a request of a previous session would sign out the current one, and the live poll and the refusal both ending it overwrote the notice.
- Ending the capture-stopped notice on any erasure: a remote-deletion check erasing a different account's local data while signed out dropped the stopped account's notice for good.

## Watch out
- The sign-in form picks sign-in vs sign-up when it mounts, from whether it has a notice: set the notice in the same update that leaves the shell.
- The staging phone suite deletes each case's accounts and does not relaunch; local device cases always restarted the ended device, which hid this. Tests for session ends must not relaunch first.
- An e2e that stubs a 401 while the real session is valid no longer signs out: the /me re-check answers 200.

In the code: app/account/session-refusal.ts, app/account/useSessionRefusal.ts, App.tsx endRefusedSession/leaveSignedInShell/signOutOfServer, app/offline/useLastSession.ts refuseSession, domain/capture-session.ts stoppedCaptureOwner, tests/e2e/session-ended.spec.ts, tests/device/accounts.spec.ts (no-relaunch case).
- On Android the capture tick's 401 is what races a deletion; web e2e cannot reach capture, so its rule lives in a tested domain predicate.

In the code: domain/capture-session.ts isStoppedNoticeOver, app/native/useCaptureSession.ts (takes erasingOwner), tests/e2e/account-deletion.spec.ts ("a refusal that lands…").

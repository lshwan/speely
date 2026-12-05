---
title: "A sign-out must not race a live refresh into rewriting the offline-start ids, and how tests force IndexedDB races"
author: Shlee472
date: 2026-12-05
branch: lshwan/offline-start-race-learning
cost: { minutes: 5, tokens: 10625 }
id: l-88eb37b4
scope: repo
status: active
src: agent
touches:
  - app/offline/useLastSession.ts
  - tests/e2e/offline-cold-start.spec.ts
  - tests/device/offline.spec.ts
  - security/scan-secrets.py
---

## Decided
- The last-session ids are written only after the server confirmed a session in this run; sign-out clears that flag. A live poll answered while sign-out is erasing the record would otherwise write the signed-out account back, because the poll keeps the `me` from the render that started it.
- To test a race against an IndexedDB write, an e2e test keeps a readwrite transaction open on the store (re-issuing a get in each onsuccess until a flag clears), which makes the app's own erase wait.

## Tried and ruled out
- Releasing the held poll with route.continue after sign-out: the server session is gone, so it answers 401 and never reaches the bug. Fetch the response first (route.fetch), then fulfill later.
- waitForRequest set up after clock.fastForward: the request can go out while fastForward is still running. Resolve a promise from the route handler instead.

## Watch out
- gitleaks' generic-api-key rule (CI source-secrets job) flags a fixed UUID assigned to a name containing "Key". Name the constant for what it is.
- A test helper that opens an IndexedDB database the app has not created yet creates it empty at version 1 and breaks the app's own upgrade; check indexedDB.databases() first.

In the code: app/offline/useLastSession.ts (remember), tests/e2e/offline-cold-start.spec.ts (holdOfflineStartStore), tests/device/offline.spec.ts (hasRememberedSession), security/scan-secrets.py.

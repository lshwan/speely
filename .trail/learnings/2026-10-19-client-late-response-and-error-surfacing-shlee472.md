---
title: Client late-response and error-surfacing fixes
author: Shlee472
date: 2026-10-19
branch: lshwan/client-bugs
cost: { minutes: 7, tokens: 140410 }
touches:
  - app/App.tsx
  - tests/e2e/core.spec.ts
  - app/api.ts
  - tests/client/api-contracts.test.ts
  - tests/client/native-api.test.ts
---

## Decided
- app/api.ts: an unreadable (non-JSON) response body becomes ApiClientError status 502 whatever the HTTP status, original kept in details.status. Callers treat 400/409 as definite refusals (ImportDialog deletes a queued import on 400), so a proxy's 4xx page must not read as one.
- Sharing (App.tsx) member load surfaces failures through an onError prop wired to setError, like the sibling run()-based actions.

## Tried and ruled out
- Reproducing "late DesignDraftPanel save lands in another group": the panel is keyed by `${userId}:${group}` in App.tsx, so a group switch remounts it and late setState is dropped. App.save can't hit it via the selector either: group selects are disabled while busy.

## Watch out
- Playwright e2e uses fixed ports 8788/4173 with reuseExistingServer:false; another Orca worktree running e2e blocks yours. Wait for the ports, don't kill the other run.
- No jsdom/testing-library in this repo: component behaviour is tested via Playwright (or mounting through Vite as in stored-model-output.spec.ts).

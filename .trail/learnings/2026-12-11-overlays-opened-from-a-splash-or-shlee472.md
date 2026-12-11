---
title: "Overlays opened from a splash or loading screen render beside it, never inside it"
author: Shlee472
date: 2026-12-11
branch: lshwan/offline-sheet
cost: { minutes: 8, tokens: 123164 }
id: l-515abf1d
scope: repo
status: active
src: agent
touches:
  - app/import/PendingImportRecovery.tsx
  - app/offline/OfflineEntry.tsx
  - tests/e2e/offline-cold-start.spec.ts
  - app/styles/base.css
---

## Decided
The offline start screen is a `.loading` splash. Its styles (display-size bold text, and overrides on every descendant span and button) leak into anything nested inside it. The import sheet it opens is now rendered as a sibling of that splash (a fragment), not as a child. The held-request card says only what the user needs, one line per action. No mechanism wording like "요청 ID" appears.

## Tried and ruled out
Fixing the leak in CSS (resetting font and weight on `.modal`): it fights every `.loading` descendant rule one by one. Moving the dialog out of the splash removes them all at once.

## Watch out
- Any new dialog or sheet opened from a `.loading` screen must be rendered outside the `main`.
- Before fixing, the offline start still worked in Playwright: only the type and scrolling were wrong. Only a computed-style check catches it (status text font size and weight equal to body's).
- Another worktree's Playwright may hold the default e2e ports 4273/8888. Run a single spec on free ports with SPEELY_E2E_PORT and SPEELY_E2E_API_PORT instead of stopping theirs.

In the code: app/offline/OfflineEntry.tsx, app/import/PendingImportRecovery.tsx, app/styles/base.css (.loading), tests/e2e/offline-cold-start.spec.ts ("held request sheet" test).

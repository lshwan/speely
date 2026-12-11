---
title: "Overlays opened from a splash or loading screen render beside it, never inside it"
author: Shlee472
date: 2026-12-11
branch: lshwan/offline-sheet
cost: { minutes: 14, tokens: 151342 }
id: l-515abf1d
scope: repo
status: active
src: agent
touches:
  - app/import/PendingImportRecovery.tsx
  - app/offline/OfflineEntry.tsx
  - tests/e2e/offline-cold-start.spec.ts
  - app/styles/base.css
  - tests/e2e/startup-reconnect.spec.ts
  - tests/e2e/helpers/remembered-session.ts
  - app/offline/useLastSession.ts
  - ".github/workflows/check.yml"
---

## Decided
The offline start screen is a `.loading` splash. Its styles (display-size bold text, and overrides on every descendant span and button) leak into anything nested inside it. The import sheet it opens is now rendered as a sibling of that splash (a fragment), not as a child. The held-request card says only what the user needs, one line per action. No mechanism wording like "요청 ID" appears.
After an offline restart, whatever depends on the remembered session reads the last-session record in IndexedDB. That covers the offline start screen and the sign-out notice after a refused reconnect. The app writes this record in the background, without awaiting it. A test that reloads as soon as the ledger shows races that write. When it loses, the app correctly behaves as if no session was ever remembered. Such tests poll the remembered owner before the reload.
Before citing another CI run as evidence that a test flakes, confirm the test failed there. A failing shard's `gh run view <id> --log-failed` prints that shard's whole Playwright list, passing tests included. Match the `✘` line for the test, or the numbered summary entry under "failed".

## Tried and ruled out
Fixing the leak in CSS (resetting font and weight on `.modal`): it fights every `.loading` descendant rule one by one. Moving the dialog out of the splash removes them all at once.
Treating the missed notice as a product bug: with no record, the device cannot know that a session ended. Showing a notice anyway would be a guess.
`grep -q "<spec>.*<case>"` on the failed log: it also matched the `✓` line for the same case. That wrongly cited an unrelated branch's run as a second failure, and the orchestrator's review failed the PR on that evidence.

## Watch out
- Any new dialog or sheet opened from a `.loading` screen must be rendered outside the `main`.
- Before fixing, the offline start still worked in Playwright: only the type and scrolling were wrong. Only a computed-style check catches it (status text font size and weight equal to body's).
- Another worktree's Playwright may hold the default e2e ports 4273/8888. Run a single spec on free ports with SPEELY_E2E_PORT and SPEELY_E2E_API_PORT instead of stopping theirs.

- The plain connection screen and the offline start screen show the same alert text ("로그인 상태를 확인할 수 없어요"). Waiting for that alert does not prove the offline start engaged.
- The race is there by construction (the write is not awaited, and the reload follows the first ledger render; learning l-d6c19a15 notes the unawaited write). It was seen once, on CI run 48824854367, and never locally. To reproduce it, forget the last session just before the reload.

In the code: app/offline/OfflineEntry.tsx, app/import/PendingImportRecovery.tsx, app/styles/base.css (.loading), tests/e2e/offline-cold-start.spec.ts ("held request sheet" test); tests/e2e/helpers/remembered-session.ts (rememberedSessionOwner), used by tests/e2e/startup-reconnect.spec.ts and offline-cold-start.spec.ts; app/offline/useLastSession.ts (remember, refuseSession).
A claim that a failure "predates the PR" or "happened on another branch" needs the failing line quoted, not a grep hit.

In the code: gh run view <id> --log-failed | grep -E "✘.*<spec>"; the CI workflow .github/workflows/check.yml (browser-e2e shards).

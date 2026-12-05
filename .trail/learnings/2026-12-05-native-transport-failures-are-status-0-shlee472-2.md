---
title: "Native transport failures are status-0 client errors, and load failures own a banner that clears when the ledger loads"
author: Shlee472
date: 2026-12-05
branch: lshwan/blind-errors
cost: { minutes: 47, tokens: 172821 }
id: l-8bd1a797
scope: repo
status: active
replaces: l-c72bc23d
src: agent
touches:
  - app/App.tsx
  - tests/e2e/ledger-unavailable.spec.ts
  - app/api.ts
  - server/app.ts
  - tests/client/api-contracts.test.ts
  - tests/client/native-api.test.ts
  - tests/e2e/sharing-invites.spec.ts
  - tests/server/api.test.ts
  - tests/e2e/sign-up-name.spec.ts
  - app/account/PasswordPanel.tsx
---

## Decided
- CapacitorHttp rejections (Android "Failed to connect to /127.0.0.1:4183", iOS "The request timed out.") used to reach the screen raw because api() never caught them. They map in app/api.ts to the web path's fixed messages: ApiClientError status 0, an offline-specific message when navigator.onLine is false. Native timeout vs. connect failure is not separated; the platform text is the only signal and must not be parsed.
- The uncertain-save notice depends on whether the request can change data, not on the method: a read-only POST matcher (chat, query, extraction read/columns, category suggestions, design guard/review, model ticket) gets none.
- Session and ledger load failures (loadMe, the group effect's first refresh, both manual reload buttons) go to their own `loadFailure` state, cleared by the next successful refresh. Every other error stays in `error` until dismissed or replaced.
- A signed-in call to a route the server lacks gets a fixed Korean 404 (unauthenticated calls still get the auth hook's 401).
- The sign-up name rule lives once in domain/contracts.ts (accountNameSchema).
- Real offline (Playwright context.setOffline, airplane mode) sets navigator.onLine to false, so the app shows the offline message '인터넷에 연결되어 있지 않아요'. A request that is blocked or aborted while the device still reports online shows '서버에 연결하지 못했어요'. Specs that call setOffline expect the first; specs that route.abort expect the second.
- Only missing paths under /api/ get the app's Korean "update the app" JSON 404. Any other missing URL gets a plain-text 404, so a browser asking for /robots.txt or a mistyped page isn't told to update the app.

## Tried and ruled out
- Clearing the banner on a later success by matching its fixed text: it also wiped errors from unrelated loads (a sharing list that never reloaded) on any ledger poll.

## Watch out
- Any caller deciding "may have committed" must test `status === 0` explicitly (PasswordPanel did not and was fixed).
- On the ledger-unavailable screen show `loadFailure || error`, and have every action there clear `loadFailure` first, or an old message hides the newest outcome.
- A field message inside a <label> changes the input's accessible name; put it after the label with aria-describedby.

In the code: app/api.ts (readOnlyPostPath, unreachableError), app/App.tsx (loadFailure, reloadLedger), server/app.ts (setNotFoundHandler), tests/e2e/ledger-unavailable.spec.ts, tests/e2e/sharing-invites.spec.ts, tests/e2e/startup-reconnect.spec.ts.
- Before you change any user-visible error text, run `trail grep "<old text>"` over tests/ and run every hit on desktop and mobile. A spec that matches on the text alone fails in CI even though nothing is functionally wrong.

In the code: app/api.ts (unreachableError, offlineMessage), server/app.ts (setNotFoundHandler), tests/e2e/offline-manual.spec.ts

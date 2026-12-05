---
title: "Native transport failures are status-0 client errors, and load failures own a banner that clears when the ledger loads"
author: Shlee472
date: 2026-12-05
branch: lshwan/blind-errors
cost: { minutes: 37, tokens: 149090 }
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

## Tried and ruled out
- Clearing the banner on a later success by matching its fixed text: it also wiped errors from unrelated loads (a sharing list that never reloaded) on any ledger poll.

## Watch out
- Any caller deciding "may have committed" must test `status === 0` explicitly (PasswordPanel did not and was fixed).
- On the ledger-unavailable screen show `loadFailure || error`, and have every action there clear `loadFailure` first, or an old message hides the newest outcome.
- A field message inside a <label> changes the input's accessible name; put it after the label with aria-describedby.

In the code: app/api.ts (readOnlyPostPath, unreachableError), app/App.tsx (loadFailure, reloadLedger), server/app.ts (setNotFoundHandler), tests/e2e/ledger-unavailable.spec.ts, tests/e2e/sharing-invites.spec.ts, tests/e2e/startup-reconnect.spec.ts.

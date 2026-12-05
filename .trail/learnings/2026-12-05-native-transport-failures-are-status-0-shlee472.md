---
title: "Native transport failures are status-0 client errors, so every uncertain-write check must include status 0"
author: Shlee472
date: 2026-12-05
branch: lshwan/blind-errors
cost: { minutes: 12, tokens: 169196 }
id: l-c72bc23d
scope: repo
status: active
src: agent
touches:
  - app/account/PasswordPanel.tsx
  - tests/e2e/core.spec.ts
  - app/App.tsx
  - app/account/Auth.tsx
  - app/api.ts
  - app/styles/auth.css
  - domain/contracts.ts
  - server/auth/routes.ts
  - tests/server/api.test.ts
  - tests/client/api-contracts.test.ts
---

## Decided
- CapacitorHttp rejections (Android "Failed to connect to /127.0.0.1:4183", iOS "The request timed out.") used to reach the screen raw because api() never caught them. They now map in app/api.ts to the same fixed message as the web TypeError path: ApiClientError status 0, plus the uncertain-write notice for non-GET. Native timeout vs. connect failure is not separated: the platform text is the only signal and it must not be parsed.
- A connection error banner clears on the next successful ledger refresh only when it is a read-class message (exact fixed strings, clearsOnceConnected). Write failures carry the uncertainty notice and stay. The clearing lives in App.refresh, not loadMe, so session/cold-start logic is untouched.
- The sign-up name rule (trimmed, required, max 40, no NUL) lives once in domain/contracts.ts (accountNameSchema); the form refuses a blank name next to the field before sending.

## Watch out
- Before this, a native failure was "not an ApiClientError", which callers read as uncertain. Any caller deciding "may have committed" must now test `status === 0` explicitly (PasswordPanel did not and was fixed; mayHaveRegistered, AccountDeletionPanel, RecoveryPanel already did).
- A field message inside a <label> changes the input's accessible name and breaks getByLabel(..., { exact: true }); put it after the label and link it with aria-describedby.

In the code: app/api.ts (unreachableError, clearsOnceConnected), app/App.tsx refresh, app/account/PasswordPanel.tsx, app/account/Auth.tsx, tests/e2e/startup-reconnect.spec.ts, tests/e2e/sign-up-name.spec.ts, tests/e2e/core.spec.ts (password response loss).

---
title: "Async actions run through one hook that refuses a second run, and failures keep an Error's own message"
author: Shlee472
date: 2026-12-05
branch: lshwan/c4-async-action
cost: { minutes: 23, tokens: 323628 }
id: l-d0846b80
scope: repo
status: active
src: agent
touches:
  - app/App.tsx
  - app/ledger/Sharing.tsx
  - tests/e2e/sharing-invites.spec.ts
  - app/import/TableImportReview.tsx
  - domain/contracts.ts
  - domain/extraction/table-import.ts
  - scripts/review/lint-baseline.json
  - app/account/AccountDeletionPanel.tsx
  - app/account/Auth.tsx
  - app/account/EmailVerificationPanel.tsx
---

## Decided
Components run user actions through useAsyncAction (idle / running / failed). A run started while one is running is refused, which is what makes double-submit impossible. A failure keeps an Error's own message, not only ApiClientError's: the offline stores, CSV parsing and native plugins throw Korean Errors the user should see. Non-Errors, empty messages and ZodError fall back to a generic Korean message (failureMessage). fail() during a run shows when the run ends, so a validation or uncertain-write notice never appears while the controls are still disabled.

## Tried and ruled out
Showing only ApiClientError's text and a generic message for everything else: it would replace the design-draft and import parsers' Korean errors. Testing the hook with a React renderer: Vitest runs in node with no DOM library and no new dependency is allowed, so the logic lives in a pure controller (createAsyncAction) that the tests drive directly. Passing the running listener through a ref read in a callback: the react(refs) lint rule flags it; the hook passes the listener per run instead.

## Watch out
Because a second run is refused, every control that starts an action through App's run must be disabled while App is busy, or the click silently does nothing. Sharing's invite buttons and App's consent checkbox were the cases found. A listener given to useAsyncAction (onRunningChange) still fires after unmount so a parent's busy flag never sticks.

In the code: app/async-action.ts, app/useAsyncAction.ts, domain/failure-message.ts, tests/client/async-action.test.ts, tests/e2e/sharing-invites.spec.ts.

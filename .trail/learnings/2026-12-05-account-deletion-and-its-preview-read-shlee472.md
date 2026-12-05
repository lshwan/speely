---
title: "Account deletion and its preview read other members' rows the way departure does, and Store holds only platform setup"
author: Shlee472
date: 2026-12-05
branch: lshwan/store-tail
cost: { minutes: 26, tokens: 290518 }
id: l-f901cded
scope: repo
status: active
src: agent
touches:
  - scripts/regression/eval-backup-deletion.ts
  - scripts/review/lint-baseline.json
  - server/account/pattern-consents.ts
  - server/account/pattern-contributions.ts
  - server/account/routes.ts
  - server/account/service.ts
  - server/auth/credentials.ts
  - server/backup/restore-reconciliation.ts
  - server/ledger/routes.ts
  - server/ledger/service.ts
---

## Decided
- Store is platform setup only (open, migrate, atomic, close). Every feature's SQL lives in its own repository; use cases take the Store and call repositories across features by function, never by table.
- The deletion preview reads other members' transactions through the ledger repository's departure reader (loose JSON record). A row that fails the transaction schema does not block the preview or the deletion; a payload that is not a JSON object (or not JSON) is the same StoredRecordError 500 for both. Before, both leaked a request-input ZodError 400 or a raw SyntaxError, because deletion runs the preview first.
- Stored owner ids parse with a plain stored brand (storedAccountIdSchema), like the other stored ids; the session schema's non-empty check is for request input.
- Pattern cohort suggestions exclude the ledger's members in code (member ids from the groups repository) rather than a NOT EXISTS on members; equivalent because rows are grouped per account.

## Tried and ruled out
- Rewriting Store callers by hand: a paren-aware codemod (receiver.method(args) to fn(receiver, ...)) moved ~190 call sites; it silently dropped computed boolean arguments (allowArchived), which had to be restored as a choice between two functions at the call site.

## Watch out
- Email verification and password reset still join users (auth's table) and backup's restore purge clears several features' tables directly; move them when those features next change.
- Listed dashboards return document: unknown; tests parse it with dashboardSchema.

In the code: server/account/account-deletion-impact.ts, server/account/account-deletion.ts, server/ledger/transactions.ts (othersTransactionsBesideOwner, othersTransactionsMentioning), server/account/service.ts, server/groups/service.ts, server/ids.ts.

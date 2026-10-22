---
title: "Async data layer: Store over a neutral Database, still SQLite"
author: Shlee472
date: 2026-10-22
branch: lshwan/db-postgres
cost: { minutes: 55, tokens: 399187 }
touches:
  - db/database.ts
  - db/migrate.ts
  - db/sqlite-database.ts
  - experiments/server-model/eval-jev-chat.ts
  - scripts/device/android/eval-android-categories.ts
  - scripts/device/android/eval-android-deletion.ts
  - scripts/device/android/eval-android-password.ts
  - scripts/device/android/eval-android-people.ts
  - scripts/device/android/verify-physical-jev.ts
  - scripts/regression/eval-account-recovery.ts
---

## Decided
- db/database.ts defines an async Database (prepare(sql).get/all/run, exec, atomic, close); db/sqlite-database.ts implements it on one node:sqlite connection with a FIFO task queue, and AsyncLocalStorage routes statements issued inside atomic to the open transaction. Keeping the `db.prepare(...)`/`database.exec(...)` call shape keeps the sql-interpolation and sql-in-repository architecture rules effective.
- Store is built with `await Store.openSqlite(path)` (or Store.open(database)); tables created lazily moved to async factories (EmailVerification.create, PasswordResetGrants.create, ModelDownloadBudget.create, budgetedMail).
- Authorization a write depends on runs inside the same atomic: the synchronous code was implicitly atomic per method, the async code is not.

## Tried and ruled out
- The repo's TypeScript 7 has no JS compiler API; a type-driven await codemod needs typescript@5 installed in the scratchpad.
- Passing an explicit transaction handle to every repository: AsyncLocalStorage keeps call sites unchanged and serves a future Postgres pool the same way.

## Watch out
- Any check-then-act across an await is a new race: in-memory maps (model download tickets), counters (Jev budget remaining), async predicates in .some/.filter/.map, and `return promise` inside try/finally.
- Tests that relied on synchronous ordering to land a change "while hashing" pass vacuously once reads are async; hold the hash with a mocked passwordHash gate instead (tests/server/password-reset-grants.test.ts).
- Two Store connections to one SQLite file in the same process can block the event loop for busy_timeout when their transactions interleave.

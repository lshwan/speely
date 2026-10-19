---
title: Server split status and lazily created tables (Oct 2026)
author: Shlee472
date: 2026-10-19
branch: main
cost: { minutes: 24, tokens: 84682 }
touches:
  - server/account/routes.ts
  - server/auth/credentials.ts
  - server/ledger/routes.ts
  - server/store.ts
  - server/account/account-deletion-impact.ts
  - server/account/account-deletion.ts
  - server/account/deletion-receipts.ts
  - server/account/email-verification-api.ts
  - server/account/email-verification.ts
  - server/account/password-recovery-api.ts
---

## Decided
- server/auth/ is the reference routes/service/repository slice. All routes register from server/<feature>/routes.ts (account, groups, ledger, diary) plus the account email-verification and password-recovery registrars in server/account/*-api.ts; routes.ts files run no SQL.
- Store is split feature by feature when a feature changes, not in one pass: about 150 call sites in tests, scripts and experiments use Store's group/ledger methods.

## Watch out
- Still pending: groups, ledger, diary and consent routes call Store for both rules and SQL; server/account/*-api.ts run SQL inline (recovery mail cooldowns, grant cleanup, and a direct users read in password recovery instead of auth/credentials.ts findAccountByEmail).
- Lazily created feature tables not yet in db/migrations.ts: deletion_receipts, device_erasure_keys, ai_usage, category_usage (unconditional), plus recovery_quarantine (presence = restore quarantine signal) and config-dependent mail/model tables. Tests create some of these manually.
- Timings measured Oct 2026: full Vitest ~13 s (350 tests); full Playwright e2e ~31 min; one desktop spec ~10-20 s.

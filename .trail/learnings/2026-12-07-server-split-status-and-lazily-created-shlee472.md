---
title: "Server split status and lazily created tables, after the recovery move"
author: Shlee472
date: 2026-12-07
branch: lshwan/recovery-service
cost: { minutes: 8, tokens: 142679 }
id: l-07423f05
scope: repo
status: active
replaces: l-004349
src: agent
touches:
  - scripts/operations/ledger-copy/lazy-tables.ts
  - scripts/operations/load-test/rate-limit-probe.ts
  - scripts/review/lint-baseline.json
  - server/account/password-reset-grants.ts
  - server/account/recovery-mail-cooldowns.ts
  - server/account/routes.ts
  - server/account/service.ts
  - server/app.ts
  - server/mail/mail-budget.ts
---

## Decided
- server/auth/ is the reference routes/service/repository slice. All routes register from server/<feature>/routes.ts; the one registrar left outside that shape is email verification (server/account/email-verification-api.ts).
- Password recovery now follows the shape inside server/account/: routes.ts registers the two /api/auth/recovery routes and owns their path constants, service.ts has createPasswordRecoveryService (503 guard, eligibility, cooldown, grant issue, mail task), recovery-mail-cooldowns.ts and password-reset-grants.ts hold the SQL, and the users read goes through auth/credentials.ts findAccountByEmail.
- Store is split feature by feature when a feature changes, not in one pass.

## Watch out
- Email verification still runs inline in its registrar; move it when that feature next changes, the same way.
- Lazily created feature tables not in db/migrations.ts include recovery_quarantine (presence = restore quarantine signal) and config-dependent mail/model tables (password_reset_grants, recovery_mail_cooldowns, email verification). scripts/operations/ledger-copy/lazy-tables.ts lists their creators; update its imports when a creator moves.
- PasswordResetGrants.issue throws 400 when the authorize callback returns false, so a verification revoked between the eligibility check and the locked recheck answers 400 instead of the uniform recovery response.

In the code: server/account/routes.ts (registerPasswordRecoveryRoutes), server/account/service.ts (createPasswordRecoveryService), server/account/recovery-mail-cooldowns.ts.

---
title: "Categorization suggestions always run; the agreement is per account, given at sign-up or once in the import sheet"
author: Shlee472
date: 2026-12-05
branch: lshwan/category-always
cost: { minutes: 10, tokens: 74290 }
id: l-3bef44c1
scope: repo
status: active
replaces: l-564c933d
src: agent
touches:
  - tests/e2e/jev-text-import.spec.ts
  - tests/tooling/ios-suite.test.ts
  - app/import/ImportDialog.tsx
  - app/import/TableImportReview.tsx
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - scripts/device/ios/ios-suite-cases.ts
  - scripts/device/ios/seeded-session.ts
  - scripts/operations/staging/staging-api.ts
  - scripts/regression/eval-account-recovery.ts
  - scripts/regression/eval-local-beta.ts
---

## Decided
- User decision (2026-12-05): no per-import categorization option. Reads and table imports always ask Jev for categories for accounts that agreed to `categories-v1`: a required checkbox at sign-up, or a one-time card in the import sheet for older accounts. Before that nothing is sent, rows start as 기타, and the server answers 403.
- The agreement is a `consent_events` row, not a new table: deletion and backup already cover it, no migration. The API field is optional so older clients still register; only the web form requires it.
- A failed or stopped table suggestion falls back to 기타 rows with the reason shown, since no checkbox is left to untick.

## Tried and ruled out
- `INSERT ... SELECT ?,? WHERE NOT EXISTS`: Postgres may not type bare SELECT parameters. Check then insert in one transaction (account service).

## Watch out
- In tests, "without Jev" now means an account that never agreed: e2e `registerSyntheticAccount(request, name, 'never-agreed')`, device `sharedAccount(devices, name, 'never-agreed')` or `registerNeverAgreed`. The device suite can't route native requests. The e2e `suggestEveryCategoryAsOther` route answers 기타 without Jev.
- Every UI sign-up driver must tick the agreement: e2e `submitRegistration`, device `signUp`, the iOS XCUITest `registerAccount` (label copied there), the regression scripts.

In the code: domain/jev-category.ts, server/account/{category-consents,service}.ts, server/model/jev-category.ts, app/import/CategoryConsent.tsx, app/account/Auth.tsx, server/policy-pages/privacy.html#categories

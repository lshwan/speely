---
title: "Categorization suggestions always run; the agreement is per account, given at sign-up or once in the import sheet"
author: Shlee472
date: 2026-12-05
branch: lshwan/category-always
cost: { minutes: 18, tokens: 369543 }
id: l-564c933d
scope: repo
status: active
src: agent
touches:
  - app/import/ImportDialog.tsx
  - app/import/TableImportReview.tsx
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - scripts/device/ios/ios-suite-cases.ts
  - scripts/device/ios/seeded-session.ts
  - scripts/operations/staging/staging-api.ts
  - scripts/regression/eval-account-recovery.ts
  - scripts/regression/eval-local-beta.ts
  - scripts/regression/eval-offline-shell.ts
  - scripts/regression/eval-shared-beta.ts
---

## Decided
- User decision (2026-12-05): no per-import "Jev로 분류 제안 받기" option. Reads and table imports always ask Jev for categories, for accounts that agreed to `categories-v1`.
- New accounts agree with a required checkbox at sign-up; accounts made before it see a one-time card in the import sheet ("동의하고 분류 제안 받기"). Until then nothing is sent and rows start as 기타; the server refuses /api/categories/suggest with 403.
- The agreement is a `consent_events` row (version `categories-v1`, enabled 1), not a new table: account deletion and backup restore already cover that table, and no migration was needed. The API registration field is optional so older clients and harnesses still register; only the web form requires it.
- A failed or stopped table suggestion no longer blocks the import: rows start as 기타 and the reason shows, since there is no checkbox left to untick.

## Tried and ruled out
- `INSERT ... SELECT ?,? WHERE NOT EXISTS` for an idempotent insert: Postgres may not infer parameter types in a bare SELECT list; check-then-insert inside the caller's transaction instead.

## Watch out
- "Without Jev" in tests now means an account that never agreed (e2e `registerSyntheticAccount(request, name, 'never-agreed')`) or a `page.route` that answers 기타 (`suggestEveryCategoryAsOther`). The device suite cannot route native requests, so its "jevSuggestions: false" expectations of 기타 need a phone run to adjust.
- Every UI sign-up driver must tick the agreement: e2e `submitRegistration`, device `signUp`, the iOS XCUITest `registerAccount` (label duplicated there), and the regression scripts.

In the code: domain/jev-category.ts (categoryConsentVersion, categoryAgreement, categoryDisclosure), server/account/category-consents.ts, server/model/jev-category.ts (CategoryAccess), app/import/CategoryConsent.tsx, app/account/Auth.tsx, server/policy-pages/privacy.html#categories

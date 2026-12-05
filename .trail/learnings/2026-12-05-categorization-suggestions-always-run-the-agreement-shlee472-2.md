---
title: "Categorization suggestions always run; the agreement is per account, given at sign-up or once in the import sheet"
author: Shlee472
date: 2026-12-05
branch: lshwan/category-always
cost: { minutes: 26, tokens: 240334 }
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
Every account that signs up through the form or the harness sign-up helpers now agrees to category suggestions, so its table imports ask Jev and the rows stop being 기타. Device, acceptance and iOS cases that check imported rows as 기타 (importedRow with no category) register an account that never agreed instead. A Jev stop or failure in table import now closes the table into 기타 drafts with the reason shown; to retry, reopen the table, which starts fresh (it remounts per source text), so the columns are mapped again.

In the code: tests/device/helpers/account-screens.ts `sharedAccount(..., 'never-agreed')` and `registerNeverAgreed`; tests/acceptance/helpers/device-pair.ts `neverAgreedOnTwoBrowsers`; tests/acceptance/helpers/account-api.ts `signUpByApi(..., 'never-agreed')`.
On touch and narrow screens, the mobile accessibility audit requires every link to be at least 44x44. Buttons, selects and checkbox labels get that size from the global rules. An inline text link such as "자세히" does not, so it carries the `detail-link` class.
The import dialog requires the categorization consent state. An e2e spec that mounts the dialog directly, without the app, must pass the consent itself, and `{ status: 'agreed' }` is the right value when its account signed up through the helper.

In the code: app/styles/touch.css `.detail-link`; tests/e2e/stored-model-output.spec.ts passes `categoryConsent`.

## Tried and ruled out
- `INSERT ... SELECT ?,? WHERE NOT EXISTS`: Postgres may not type bare SELECT parameters. Check then insert in one transaction (account service).

## Watch out
- In tests, "without Jev" now means an account that never agreed: e2e `registerSyntheticAccount(request, name, 'never-agreed')`, device `sharedAccount(devices, name, 'never-agreed')` or `registerNeverAgreed`. The device suite can't route native requests. The e2e `suggestEveryCategoryAsOther` route answers 기타 without Jev.
- Every UI sign-up driver must tick the agreement: e2e `submitRegistration`, device `signUp`, the iOS XCUITest `registerAccount` (label copied there), the regression scripts.

In the code: domain/jev-category.ts, server/account/{category-consents,service}.ts, server/model/jev-category.ts, app/import/CategoryConsent.tsx, app/account/Auth.tsx, server/policy-pages/privacy.html#categories
Stubbed e2e passes do not catch these: the device suite has a real Jev key and staging uses the real Jev, so a missed case fails only on its first real run. When adding a table-import case, find the siblings with `trail grep "importTableByHand"` and `trail grep "previewTable"`. The iOS table-cancel verifier (scripts/device/ios/verify-ios-file.ts) still expects 2 category requests and 2 saved rows, so the iOS case retries with rows 2 and 3 after the stop.
A missing consent prop shows up as a Vite "Cannot read properties of undefined (reading 'status')" error, and every assertion in that spec fails with "element not found". Undersized links fail only on the mobile project of accessibility.spec.ts, so a desktop-only local run passes.

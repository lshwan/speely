---
title: "iOS UI tests find web radios by label and value, framed pages follow the layout viewport, and a save conflict closes the people sheet"
author: Shlee472
date: 2026-12-09
branch: lshwan/ios-suite
cost: { minutes: 10, tokens: 66257 }
id: l-8d6d20cb
scope: repo
status: active
replaces: l-807a0447
src: agent
touches:
  - app/App.tsx
  - app/ledger/SpendDayList.tsx
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - tests/e2e/transaction-conflict.spec.ts
  - tests/e2e/app-shell.spec.ts
  - app/ledger/useLedger.ts
---

## Decided
- Measured on the dev 04a85f91 simulator run: WKWebView exposes every `<input type=radio>` to XCUITest as a plain `Other` element (label = aria-label, value "0"/"1"), never a RadioButton. The UI tests find a radio by label plus a 0/1 value; the wrapping `<label>` has the same label but no value.
- Measured: focusing a field low on a framed page blanked the page above the iOS keyboard. Inferred cause: the frame height came from visualViewport.height while WebKit pans the visual viewport down the layout viewport. Framed pages now size from the layout viewport (documentElement.clientHeight) on every platform.
- Measured: the people sheet (fixed over the lower screen on phones) stayed open after a save that returned 409 and covered the conflict panel's choices. The list now closes any open people sheet when a conflict appears; closing on every save was left alone.
- The transaction list closes an open people sheet whenever a new conflict object arrives, compared by identity.

## Tried and ruled out
- Tapping the drop zone's "파일 선택" text: the transparent file input ("내역 파일") covers it. Tap the input.
- Closing the people sheet from the iOS test: it hid the app bug the case exists to catch.
- Keying the close on the conflicting row's id: a second 409 on the same row (reopen the sheet, save again) keeps the same id, so the sheet stayed over the conflict choices again.

## Watch out
- Unverified assumption: on Android, an adjustResize WebView shrinks the layout viewport so the frame still follows the keyboard; where the keyboard shrinks only the visual viewport (Android 15+ edge-to-edge, Chrome), the frame now keeps full height and the browser scrolls to the field. Needs a device run of flows that focus a field on a framed page.
- The manual amount field groups thousands on blur ("7,300").
- Test steps written after a passing simulator run stay unverified until the next one.

In the code: ios/App/SpeelyUITests/SpeelyUITests.swift (radioOption, importSyntheticCardFile), app/App.tsx (--visible-height effect, conflictTransactionId), app/ledger/SpendDayList.tsx, tests/e2e/app-shell.spec.ts, tests/e2e/transaction-conflict.spec.ts.
- One 409 sets the conflict twice (at once, then after readTransactionConflict fetches the latest), so a sheet opened in between closes once more. That's harmless.

In the code: app/ledger/SpendDayList.tsx (transactionConflict prop), tests/e2e/transaction-conflict.spec.ts (repeat-409 step).

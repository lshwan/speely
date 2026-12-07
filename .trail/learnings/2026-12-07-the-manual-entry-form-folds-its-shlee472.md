---
title: "The manual entry form folds its optional fields under 더 보기, so tests must open it, and its amount shows thousands separators"
author: Shlee472
date: 2026-12-07
branch: lshwan/design-u3
cost: { minutes: 72, tokens: 350196 }
id: l-cb0aba48
scope: repo
status: active
src: agent
touches:
  - app/import/ManualEntryForm.tsx
  - tests/e2e/import-entry-layout.spec.ts
  - app/import/useManualEntry.ts
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - DESIGN.md
  - app/styles/import.css
  - tests/acceptance/helpers/card-text-import.ts
  - tests/acceptance/scenarios/ledger.ts
  - tests/device/helpers/ledger-screens.ts
  - tests/device/ledger.spec.ts
---

## Decided
The import sheet's manual form shows only 어디에서, 금액, 날짜, 카드·결제 수단 and 카테고리. 시간, 거래 종류, 카드 소유자, 실제 소비자 and 할부 sit in a native <details> "더 보기", which opens itself when a remounted form carries values there (time, installments other than 1, a refund, or people other than the recorder) or when a hidden field fails validation. The amount is a text field grouped by thousands ("1,234,567") and the hook strips it back to digits, so saved amounts stay exact integer won. Required disclosures use one shared component: a visible line plus <details> with the unchanged full text.
## Tried and ruled out
- getByLabel('카테고리' / '거래 종류'): a <label> wrapping a <select> includes the option text, so the exact label never matches; use getByRole('combobox', { name }).
- A "원" suffix span inside the amount label: it changes the label text and breaks getByLabel('금액', exact); it is a CSS ::after instead.
## Watch out
- A test that touches a folded field opens 더 보기 first, and only when closed (clicking an open <details> closes it): tests/e2e/helpers/ledger-actions.ts showMoreFields.
- Value checks on the manual amount expect the grouped form ('8,800'); import preview rows are not grouped.
- Disclosure summaries need 44px on touch/phone or accessibility.spec fails.
In the code: app/import/ManualEntryForm.tsx (setsMoreFields, AmountField), app/design/Disclosure.tsx, domain/won-input.ts, tests/e2e/import-entry-layout.spec.ts.

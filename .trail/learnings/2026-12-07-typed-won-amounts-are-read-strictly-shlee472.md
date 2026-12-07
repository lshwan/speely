---
title: "The manual entry form folds optional fields under 더 보기, and its amount is read strictly and never reformatted while typing"
author: Shlee472
date: 2026-12-07
branch: lshwan/design-u3
cost: { minutes: 16, tokens: 121086 }
id: l-95e4e082
scope: repo
status: active
src: agent
touches:
  - domain/won-input.ts
  - tests/domain/won-input.test.ts
  - app/import/ManualEntryForm.tsx
  - tests/e2e/import-entry-layout.spec.ts
  - app/import/useManualEntry.ts
  - ios/App/SpeelyUITests/SpeelyUITests.swift
  - DESIGN.md
  - app/styles/import.css
  - tests/acceptance/helpers/card-text-import.ts
  - tests/acceptance/scenarios/ledger.ts
  - tests/e2e/helpers/ledger-actions.ts
  - tests/device/ledger.spec.ts
---

## Decided
- The manual form shows 어디에서, 금액, 날짜, 카드·결제 수단 and 카테고리; 시간, 거래 종류, 카드 소유자, 실제 소비자 and 할부 sit in a native <details> "더 보기". It opens itself when a remounted form carries values there (time, installments other than 1, a refund, people other than the recorder) and when a hidden field fails validation (the invalid handler sets details.open on the element).
- A typed amount is never rescaled or guessed. Commas only between whole three-digit groups; a fraction only as .0 or .00 after a well-formed integer; ₩/원 and full-width digits are fine. '5.000', '4 500,00', '12,34', '1e3', a minus sign, a real fraction, zero or more than the largest amount is refused with a Korean validity message before anything is sent.
- The amount field is never changed while focused: it keeps exactly what was typed, and groups it by thousands ('1,234,567') only on blur and only when it reads cleanly. A grouped value the user edits into a bad shape ('1,234,56') is refused, not regrouped.

## Tried and ruled out
- Stripping every non-digit before parsing: turned '4,500.00' into 450000, '-5,000' into a 5,000원 purchase, '5.000' into 5.
- Live regrouping while typing (keeping the caret by digit count, treating the field's own commas specially on Backspace/Delete): ruled out after three review rounds each found a new amount-changing edge case — a multi-character insert taken as one keystroke, a comma-only selection deleting a digit, IME composition regrouped mid-word.
- Showing plain digits on focus: the value change lands after the browser's select-all, so tabbing or fill() into the field appended instead of replacing.
- flushSync to open 더 보기 inside the invalid event: components may not import react-dom.

## Watch out (tests)
- Open 더 보기 before touching a folded field, and only when it is closed (clicking an open <details> closes it): showMoreFields in tests/e2e/helpers/ledger-actions.ts.
- Selects: a <label> wrapping a <select> includes the option text, so getByLabel(exact) never matches; use getByRole('combobox', { name }).
- The "원" suffix is CSS ::after, so getByLabel('금액', { exact: true }) works.
- Amount values: a restored draft or a blurred field is grouped ('8,800'); while focused it is exactly what was typed (fill('1234567') stays '1234567' until blur). Import preview rows are not grouped.
- Disclosure and 더 보기 summaries need 44px on touch/phone or accessibility.spec fails.

In the code: domain/won-input.ts (readTypedWon, shownTypedWon), app/import/ManualEntryForm.tsx (AmountField, setsMoreFields, handleInvalid), app/design/Disclosure.tsx, tests/domain/won-input.test.ts, tests/e2e/import-entry-layout.spec.ts.

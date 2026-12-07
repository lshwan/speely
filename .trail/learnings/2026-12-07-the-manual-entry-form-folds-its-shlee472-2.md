---
title: "The manual entry form folds its optional fields under 더 보기, and its amount refuses rather than rescales what it cannot read"
author: Shlee472
date: 2026-12-07
branch: lshwan/design-u3
cost: { minutes: 22, tokens: 47026 }
id: l-ff1b7a5a
scope: repo
status: active
replaces: l-cb0aba48
src: agent
touches:
  - domain/won-input.ts
  - tests/domain/won-input.test.ts
  - app/import/ManualEntryForm.tsx
  - app/import/useManualEntry.ts
  - tests/e2e/import-entry-layout.spec.ts
  - tests/e2e/helpers/ledger-actions.ts
---

## Decided
The manual form shows 어디에서, 금액, 날짜, 카드·결제 수단 and 카테고리; 시간, 거래 종류, 카드 소유자, 실제 소비자 and 할부 sit in a native <details> "더 보기". It opens itself when a remounted form carries values there (time, installments other than 1, a refund, people other than the recorder) and when a hidden field fails validation.
The amount is a text field shown grouped by thousands. It is read, never stripped: separators, 원/₩ and full-width digits are fine; a fraction of zeros is dropped; a minus sign, a non-zero fraction, letters, zero or more than the largest amount is refused with a Korean validity message before submit. Stripping every non-digit had turned "4,500.00" into 450,000 and "-5,000" into a 5,000원 purchase.
## Tried and ruled out
- flushSync to render 더 보기 open inside the invalid event: components may not import react-dom. The handler sets details.open on the element; its toggle event syncs React state, and the browser can then focus the field.
- getByLabel('카테고리' / '거래 종류'): a <label> wrapping a <select> includes the option text; use getByRole('combobox', { name }).
## Watch out
- Tests that touch a folded field open 더 보기 only when it is closed (clicking an open <details> closes it): showMoreFields in the e2e helpers.
- Manual amount values in tests are grouped ('8,800'); import preview rows are not.
- Regrouping keeps the caret by counting digits before it; count full-width digits the same way on both sides.
In the code: domain/won-input.ts (readTypedWon, shownTypedWon, caretAfterDigits), app/import/ManualEntryForm.tsx (AmountField, setsMoreFields, handleInvalid), tests/e2e/import-entry-layout.spec.ts, tests/e2e/helpers/ledger-actions.ts.

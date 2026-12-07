---
title: "The transactions list pages by Seoul month on the client, and bulk confirm is held for an undo window instead of reversed"
author: Shlee472
date: 2026-12-07
branch: lshwan/design-u7
cost: { minutes: 32, tokens: 386132 }
id: l-dca6908e
scope: repo
status: active
src: agent
touches:
  - app/ledger/bulk-confirm-hold.ts
  - app/ledger/useBulkConfirm.ts
  - tests/client/bulk-confirm-hold.test.ts
  - tests/domain/spend-days.test.ts
  - tests/e2e/transaction-list.spec.ts
  - DESIGN.md
  - app/App.tsx
  - app/ledger/CategoryIcon.tsx
  - app/ledger/MonthTransactionList.tsx
  - app/ledger/PeopleFields.tsx
---

## Decided
- Design unit 7 (Q1, 2026-12-07): 소비 내역 shows one Seoul month at a time with sticky day headings; spend-date order (date, time with no-time last, newest record, id) is a pure client function, so the server's created_at order and every query stay as they were. 분류 확인 lists the whole inbox under day headings, with no month switch.
- 제안대로 모두 확인 is deferred: the rows are held for 5 s with 실행 취소 and nothing is sent until the window ends or the user leaves 분류 확인; a ledger/account switch drops the hold unsent; the save waits while another action runs (one action at a time). Reversal was ruled out because confirm also writes the pattern contribution.

## Watch out
- Any test that reads 소비 내역 must walk the months (이전 달 until disabled, then 다음 달): rows dated outside this Seoul month are not on screen. The e2e and device `readList` helpers and e2e `listedMerchants` do this.
- After pressing 제안대로 모두 확인 a test must wait out the window (`confirmAllSuggested` in the e2e and device helpers) or leave the page before checking the server or another device.
- The people text a test reads is the visually hidden `.people-summary` ("나 기록 · 카드: A · 소비: B"); the date is the row's `.transaction-day[data-date]`.
- On phones, visually hidden absolute children escape `.page-body` and scroll the document unless their row is positioned (`.transaction { position: relative }`).

In the code: domain/spend-days.ts, app/ledger/{MonthTransactionList,ReviewList,SpendDayList,TransactionRow,PeoplePopover}.tsx, app/ledger/useBulkConfirm.ts + bulk-confirm-hold.ts, tests/e2e/helpers/ledger-views.ts, tests/device/helpers/ledger-{views,screens}.ts.

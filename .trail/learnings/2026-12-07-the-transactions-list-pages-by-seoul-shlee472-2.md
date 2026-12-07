---
title: "The transactions list pages by Seoul month on the client, and bulk confirm is held for an undo window instead of reversed"
author: Shlee472
date: 2026-12-07
branch: lshwan/design-u7
cost: { minutes: 1, tokens: 2259 }
id: l-ab31db8c
scope: repo
status: active
replaces: l-dca6908e
src: agent
touches:
  - domain/spend-days.ts
  - app/ledger/useBulkConfirm.ts
---

## Decided
- The transactions list pages by Seoul month with sticky day headings (user decision Q1). It opens on this month or, when that is empty, the latest month with spending up to today, and keeps following that until the user steps months, so an import of last month's statement lands in view. Spend-date order (date, time with no-time last, newest record, id) is a pure client function, so the server's order and queries never needed to change. The review inbox has no month switch, so its day headings name the month.
- Bulk confirm is deferred, not reversed, because a confirm also writes the pattern contribution and undoing it would need a new server path. Rows are held 5 s with 실행 취소 and nothing is sent until the window ends. Leaving 분류 확인 saves at once; a ledger switch saves first and switches only once every row saved, since leaving the ledger's inbox is the same exit. Only sign-out or an account change drops the hold unsent. The save waits while another action runs, because only one runs at a time.

## Watch out
- Tests reading 소비 내역 must walk the months (이전 달 until disabled, then 다음 달); the e2e and device `readList` helpers and e2e `listedMerchants` do.
- After 제안대로 모두 확인 a test waits out the window (`confirmAllSuggested`) or leaves the page.
- Row people text for tests is the visually hidden `.people-summary`; the date is `.transaction-day[data-date]`.
- Visually hidden absolute children scroll the document on phones unless their row is positioned.

In the code: domain/spend-days.ts, app/ledger/{MonthTransactionList,ReviewList,SpendDayList,TransactionRow,PeoplePopover}.tsx, app/ledger/useBulkConfirm.ts + bulk-confirm-hold.ts, App.tsx switchLedger.

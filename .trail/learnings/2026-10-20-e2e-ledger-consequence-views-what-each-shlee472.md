---
title: "E2E ledger consequence views: what each view counts"
author: Shlee472
date: 2026-10-20
branch: lshwan/e2e-details
cost: { minutes: 39, tokens: 332504 }
touches:
  - tests/e2e/helpers/ledger-accounts.ts
  - tests/e2e/helpers/ledger-views.ts
  - tests/e2e/ledger-consequences.spec.ts
  - tests/e2e/ledger-import-consequences.spec.ts
  - tests/e2e/account-deletion.spec.ts
  - tests/e2e/outbox-membership-recovery.spec.ts
  - tests/e2e/outbox-session-recovery.spec.ts
  - tests/e2e/core.spec.ts
  - tests/e2e/offline-manual.spec.ts
  - tests/e2e/shared-classification.spec.ts
---

## Decided
- tests/e2e/helpers/ledger-views.ts expectLedgerViews takes declared rows (LedgerRow: base category, optional shared category, status, recorder/card holder/spender names, refund) plus the diary's widgets and filters, and derives each diary widget, the 소비 내역 rows and the 분류 확인 badge/inbox. Same design as tests/device/helpers/ledger-views.ts; build rows with recordedRow (manual: people = recorder), importedRow (import/API seed: suggested, people 미확인) and refundRow.
- The helper works out the Seoul date with Intl (Asia/Seoul), not domain seoulDate: deriving it with the app's code hid a UTC regression in the month-boundary test.
- Suggested rows count in every total and bar. The total widget's "분류 확인 N건" counts every owner's suggestions in range; the nav badge and inbox count only the viewer's own rows.
- A refund's category and people follow its purchase on the server too (PATCH of the purchase moves both bars).
- Leaving a ledger keeps the leaver's rows (recorder shows 공유 멤버) and clears them as card holder/spender and from others' widget filters; deleting an account removes its own rows.
- Seoul month boundary: page.clock.setFixedTime and pass the same `now` to the helper. Restore: in-process createApp on a restored copy with page.route to it; sessions are revoked, so log in again.

## Tried and ruled out
- Reading the review category from the row's first <select>: it is the people (카드 소유자) select; target select[aria-label$=" 분류"].
- Identifying people by name when two test accounts share one (core.spec signup gave both '테스터'): give the second a distinct name.

## Watch out
- Below 700px .category-tag is display:none, so phone users never see list categories or "확인 전"; the helper still reads them through textContent on both projects.
- Review-page category edits change client rows before confirmation, so the diary bars move before anything is saved; assert after reload.
- A CSV opens the table review only after 표 구조 확인; an XLSX opens it by itself.
- Other worktrees may hold the default e2e slots (4273+/8888+); run locally with SPEELY_E2E_PORT/SPEELY_E2E_API_PORT on free ports.

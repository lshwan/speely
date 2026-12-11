---
title: "Table import refuses a selection that mixes plus and minus amounts, and its total shows the ledger effect"
author: Shlee472
date: 2026-12-11
branch: lshwan/table-sign
cost: { minutes: 8, tokens: 33029 }
id: l-8fc7200b
scope: repo
status: active
src: agent
touches:
  - app/import/TableReviewSteps.tsx
  - domain/extraction/table-import.ts
  - tests/domain/table-import.test.ts
  - tests/e2e/table-sign-selection.spec.ts
  - app/import/TableImportReview.tsx
  - tests/e2e/table-review.spec.ts
  - app/account/useSettingsSection.ts
  - app/import/ImportDialog.tsx
  - app/import/IssuerStatus.tsx
  - app/ledger/PeoplePopover.tsx
---

## Decided
- A table import selection holding both plus and minus amounts is refused for 소비 and for 취소·환불 alike, with a message naming the rows to deselect (the minus rows for 소비, the plus rows for 취소·환불). The preview button is disabled with that reason, not refused on tap.
- This is the most reversible reading of an open product choice: the alternative, setting each row's kind from its sign, contradicts the recorded one-kind-per-table decision (implementation-progress.md). If the user later picks per-row kinds, this guard is the one place to change.
- All-minus rows as 소비 stay refused; all-plus rows as 취소·환불 stay allowed, because some card exports list refunds as positive amounts in their own table.
- Preview rows keep the signed amount; saved amounts are made positive and the kind carries the direction.
- The 점검 total is the source rows' signed sum until a kind is chosen, then the ledger effect of saving as that kind (refunds negative, through signedWon), so the sign on screen always matches what the ledger will do. A refused mixed selection shows the would-be effect beside its refusal reason.
- The 행 and 점검 counts use the readable-row base the sign choice uses ("전체 · N개"); unreadable rows are counted separately.

## Tried and ruled out
- Checking only 소비 against minus rows: choosing 취소·환불 then saved a mixed selection as all refunds, moving the ledger by -92,300원 where the rows summed to +2,300원 (blind session, staging, 2026-12-11).
- Showing the source rows' signed sum after a kind is chosen: an all-plus selection saved as 취소·환불 read +4,250원 while the ledger moved -4,250원.

## Watch out
- The rows step does not render the shared notice; a stale notice shows up on 점검. Notices clear on step change and on selection or approval edits.

In the code: domain/extraction/table-import.ts (`tableSelectionSignProblem`, `tableSelectionTotalWon`, `TablePreviewRow`), domain/ledger.ts (`signedWon`), app/import/TableReviewSteps.tsx (`approveBlockedReason`, `exclusionLabel`), app/import/TableImportReview.tsx (`goToStep`, `invalidateApproval`); tests/domain/table-import.test.ts, tests/e2e/table-sign-selection.spec.ts.

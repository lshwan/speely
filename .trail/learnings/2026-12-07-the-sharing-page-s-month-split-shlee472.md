---
title: "The sharing page's month split counts by spender like the statistics, and joining sits behind a toggle every test must tap"
author: Shlee472
date: 2026-12-07
branch: lshwan/design-u9
cost: { minutes: 46, tokens: 254952 }
id: l-b86be602
scope: repo
status: active
src: agent
touches:
  - app/ledger/Sharing.tsx
  - tests/domain/member-spending.test.ts
  - tests/e2e/core.spec.ts
  - DESIGN.md
  - app/App.tsx
  - app/ledger/Chat.tsx
  - app/ledger/MemberSpendingList.tsx
  - app/styles/base.css
  - app/styles/ledger.css
  - app/styles/shell.css
---

## Decided
- Each member's share of the month is the statistics' this-month shares grouped by spender (consumer), so refunds count negative and instalments by month; rows with no spender, or a spender no longer in the member list, go to one 미확인 line so the parts always add up to the month total.
- The split is drawn only after the member list has loaded; against an empty list every won would show as 미확인.
- Joining with a code is the secondary path: the code field appears only after pressing 초대 코드로 참여.
- Chat and sharing render their own headings (no shared page heading, no Latin eyebrow, no 소비 가져오기 button there).

## Watch out
- Any test or script that joins by code must press 초대 코드로 참여 first (e2e, device helper submitInvite, eval-shared-beta).
- Tests that expected 소비 가져오기 while still on the sharing page must move to another page first.
- A scrollable list with no focusable content fails axe's scrollable-region-focusable at 200%/400% zoom; give it tabIndex 0.
- Default e2e ports may be held by another worktree's run; pick another pair.

In the code: domain/member-spending.ts spendingByMember; app/ledger/Sharing.tsx, MemberSpendingList.tsx, Chat.tsx; tests/e2e/sharing-chat-layout.spec.ts; SPEELY_E2E_PORT / SPEELY_E2E_API_PORT env vars.

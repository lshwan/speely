---
title: "The sharing page's month split counts by spender like the statistics, and joining sits behind a toggle every test must tap"
author: Shlee472
date: 2026-12-07
branch: lshwan/design-u9
cost: { minutes: 37, tokens: 297047 }
id: l-be4a9821
scope: repo
status: active
src: agent
touches:
  - DESIGN.md
  - app/ledger/Chat.tsx
  - app/ledger/Sharing.tsx
  - app/styles/base.css
  - app/styles/ledger.css
  - app/styles/shell.css
  - tests/e2e/sharing-chat-layout.spec.ts
  - tests/domain/member-spending.test.ts
  - tests/e2e/core.spec.ts
  - app/App.tsx
  - app/ledger/MemberSpendingList.tsx
---

## Decided
- Each member's share of the month is the statistics' this-month shares grouped by spender (consumer), so refunds count negative and instalments by month; rows with no spender, or a spender no longer in the member list, go to one 미확인 line so the parts always add up to the month total.
- The split is drawn only after the member list has loaded; against an empty list every won would show as 미확인.
- Joining with a code is the secondary path: the code field appears only after pressing 초대 코드로 참여.
- Chat and sharing take their title from the page frame's shared heading slot (no Latin eyebrow, no 소비 가져오기 button there); on phones the shell visually hides chat's title. Sharing's page body is a flex column so the member list is the scroller; chat's history is the scroller in the same way.

## Watch out
- Any test or script that joins by code must press 초대 코드로 참여 first (e2e, the device helper that submits an invite, the shared-beta eval script).
- A scrollable list with no focusable content fails axe's scrollable-region-focusable at 200%/400% zoom; give it tabIndex 0.
- Default e2e ports may be held by another worktree's run; pick another pair.

In the code: domain/member-spending.ts spendingByMember; app/ledger/Sharing.tsx, MemberSpendingList.tsx, Chat.tsx; app/styles/shell.css (.page-chat/.page-share .page-body); tests/e2e/sharing-chat-layout.spec.ts; SPEELY_E2E_PORT / SPEELY_E2E_API_PORT env vars.

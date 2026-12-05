---
title: Splitting components out of App means hand-carrying lint entries and routing their API calls through hooks
author: Shlee472
date: 2026-12-04
branch: lshwan/app-components-out
cost: { minutes: 10, tokens: 164956 }
id: l-630970a4
scope: repo
status: active
src: agent
touches:
  - app/App.tsx
  - app/account/Auth.tsx
  - app/account/useCredentialAuth.ts
  - app/design/BrandMark.tsx
  - app/design/CustomRangeInputs.tsx
  - app/design/WidgetBody.tsx
  - app/ledger/Chat.tsx
  - app/ledger/Sharing.tsx
  - app/ledger/useLedgerChat.ts
  - app/ledger/useSharingRequests.ts
---

## Decided
Moving an inline component out of App into its own file is not a pure file move for the baselines: App keeps its own imports, so any moved component that calls the API (or loads zod) becomes a new component-imports / component-packages violation in a file whose baseline is zero. Those components reach the API through a small stateless hook named for the concern, returning a frozen object of request functions; their UI state stays in the component.
Lint entries are carried by hand: per-rule totals across the baseline stay equal, new files get the counts the moved code brings, App's counts drop.

## Tried and ruled out
Hand-adding the moved components' architecture entries to the baseline: total component-imports would rise by one per moved component (App still imports the API itself), which the shrink-only rule forbids.
`npm run lint -- --update-baseline` / `check:architecture -- --update-baseline` to record the split: both refuse to add entries for new files, so they cannot carry a split.
The undone first attempt was only a restart on a newer dev, not a dropped approach.

## Watch out
`npm run lint` prints its report on stderr; capture with `2>&1` after the file redirect, not before.
Keep the baseline's key order: files and rules sorted with JavaScript localeCompare, not Python sort (case and punctuation order differ, giving a noisy diff).
A duplicated helper in moved code (e.g. a one-letter parameter) adds a new id-length count; spell the copy out.
`format:check` needs the pinned ruff in `.cache/format-tools` in a fresh worktree.

In the code: app/account/useCredentialAuth.ts, app/ledger/useSharingRequests.ts, app/ledger/useLedgerChat.ts; scripts/review/lint-baseline.json; scripts/review/violation-baseline.ts (countViolations sorts with localeCompare).

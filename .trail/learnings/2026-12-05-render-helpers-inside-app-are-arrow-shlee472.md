---
title: "Render helpers inside App are arrow consts so they keep the signed-in account's null check"
author: Shlee472
date: 2026-12-05
branch: lshwan/d3b-page-lookups
cost: { minutes: 8, tokens: 187617 }
id: l-b88efca1
scope: repo
status: active
src: agent
touches:
  - app/App.tsx
  - scripts/review/lint-baseline.json
  - app/design/WidgetBody.tsx
---

## Decided
App's per-page render helpers (and any helper declared after the early returns that guard `me`) are `const name = () => …`, not `function name() {}`. TypeScript keeps the narrowing of a const (`me` is non-null after `if (!me) return …`) inside arrow functions created after the check, but not inside function declarations, because those are hoisted above the check.

## Tried and ruled out
Function declarations: every `me.user.id` inside them fails with "possibly null". Adding `me!` or passing `me` as a parameter: the first is banned (no-non-null-assertion), the second shadows the outer name for no gain.

## Watch out
Moving one of these helpers above the guards silently drops the narrowing again; keep them after the last early return.

In the code: app/App.tsx renderPage / renderDashboard / renderTransactionList / renderSettings / renderPageHeading.

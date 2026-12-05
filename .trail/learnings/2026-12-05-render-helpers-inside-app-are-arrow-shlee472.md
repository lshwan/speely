---
title: "Render helpers inside App are arrow consts so they keep the signed-in account's null check"
author: Shlee472
date: 2026-12-05
branch: lshwan/d3b-page-lookups
cost: { minutes: 10, tokens: 196756 }
id: l-b88efca1
scope: repo
status: active
src: agent
touches:
  - app/App.tsx
  - scripts/review/lint-baseline.json
  - app/design/WidgetBody.tsx
  - app/styles/dashboard.css
  - tests/e2e/accessibility.spec.ts
---

## Decided
App's per-page render helpers (and any helper declared after the early returns that guard `me`) are `const name = () => …`, not `function name() {}`. TypeScript keeps the narrowing of a const (`me` is non-null after `if (!me) return …`) inside arrow functions created after the check, but not inside function declarations, because those are hoisted above the check.
When App's pages became one switch, each page returns { main, aside? } instead of one fragment. The dashboard's widget inspector is an `aside` and must stay a sibling after `<main>`, as it was before the refactor.

## Tried and ruled out
Function declarations: every `me.user.id` inside them fails with "possibly null". Adding `me!` or passing `me` as a parameter: the first is banned (no-non-null-assertion), the second shadows the outer name for no gain.
Putting the inspector at the end of the dashboard's main content: it is position: fixed, so layout would not move, but an `aside` inside `main` is no longer a top-level complementary landmark, which axe's best-practice rule (run by the accessibility e2e spec) reports.

## Watch out
Moving one of these helpers above the guards silently drops the narrowing again; keep them after the last early return.

In the code: app/App.tsx renderPage / renderDashboard / renderTransactionList / renderSettings / renderPageHeading.
`.app:has(.inspector) .main` pads the main column on phones for the sheet; it matches either way, so CSS will not warn you if the sheet moves.

In the code: app/App.tsx PageView, renderDashboard, renderPage; app/styles/dashboard.css .inspector; tests/e2e/accessibility.spec.ts.

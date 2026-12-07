---
title: "A diary widget's measure, receipt rows and receipt total are optional fields read with defaults, and the planner never sees them"
author: Shlee472
date: 2026-12-07
branch: lshwan/design-u5
cost: { minutes: 1, tokens: 1719 }
id: l-f30262f0
scope: repo
status: active
src: agent
touches:
  - domain/contracts.ts
  - domain/widget-figures.ts
  - app/design/WidgetBody.tsx
  - app/design/WidgetInspector.tsx
  - domain/design-plan.ts
  - tests/domain/widget-figures.test.ts
  - tests/e2e/helpers/ledger-views.ts
---

## Decided
- Design unit 5 (user decision Q9, 2026-12-07): what a widget counts and how many rows it lists live in its own definition. `measure` (sum|count), `rowLimit` (1–20) and `totalScope` (period|listed) are optional zod fields; one domain resolver fills the defaults (sum, 8, period), which are the old figures.
- They are optional, not zod defaults, so a document keeps its exact stored shape. An older installed app re-parses with its strict schema before saving or drafting, and would reject keys a server-side default had added. With optional fields, only a widget someone actually edited carries them.
- Every data widget shows a scope line built from its query (period, category, merchant, people by name). The receipt's bottom line says what it sums: "기간 전체 N건 합계" or "위 N줄 합계". Receipt rows sort by date, then createdAt, then id, so the listed rows are stable.
- The on-device planner's grammar and prompt do not carry these fields; its view of the document strips them, to keep P16's planner input unchanged.

## Tried and ruled out
- `.default()` on the new fields: the server's save parse would write them into every document, and older apps could then no longer save.

## Watch out
- replaceWidget from the planner resets a widget's definition to the defaults.
- The scope label omits a custom range's year only when the date is in the viewer's current Seoul year; tests pass that date explicitly.

In the code: domain/contracts.ts (widgetFields), domain/widget-figures.ts, app/design/WidgetBody.tsx, app/design/WidgetInspector.tsx (RowLimitField), domain/design-plan.ts (currentDesign), tests/domain/widget-figures.test.ts, tests/e2e/helpers/ledger-views.ts.

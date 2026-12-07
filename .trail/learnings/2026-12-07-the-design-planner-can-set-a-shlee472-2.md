---
title: "The design planner can set a widget's measure, receipt rows and receipt total, and sees their current values"
author: Shlee472
date: 2026-12-07
branch: lshwan/u5-planner
cost: { minutes: 10, tokens: 22678 }
id: l-0997693f
scope: repo
status: active
replaces: l-1f0cffbf
src: agent
touches:
  - domain/design-plan.ts
  - tests/domain/design-generation.test.ts
  - domain/widget-figures.ts
  - tests/e2e/design-receipt-plan.spec.ts
---

## Decided
- Q9 follow-up (2026-12-07): 다이어리 꾸미기 sets the optional widget fields through setWidgetMeasure / setWidgetRowLimit / setWidgetTotalScope (index, value, widget:null); new and replaced widgets may carry them.
- The grammar offers each op only on widgets whose kind reads the field (one domain table, also used by the inspector and the prompt).
- The planner sees each widget's resolved values (defaults filled), so "3줄 더" works; this changed P16's planner input on purpose.
- Bad values are refused; a field a kind never reads is dropped from a full widget, refused on a set op.
- A same-kind replacement compares its values against the widget as the planner saw it (the original document), and otherwise keeps the values of the widget as earlier actions in the plan left it. Restating what was shown changes nothing, so stored shape and earlier set ops survive.

## Tried and ruled out
- Showing only explicitly set fields and stating defaults in the prompt: a small model is less reliable adding to a default it cannot see.
- Comparing against the widget as the plan already changed it: a replacement restating the shown rowLimit 8 then undid an earlier setWidgetRowLimit 5.
- Comparing against the original alone and keeping its values: an earlier set op was dropped when the replacement omitted the field.

## Watch out
- The action array is capped at 12.
- Older apps reject a widget carrying these keys; release server first, then the app.

In the code: domain/design-plan.ts (withDefinitionKept seen/current, definedWidget, shownDefinition, designPlanGrammar), domain/widget-figures.ts (widgetDefinitionKinds), tests/domain/design-generation.test.ts, tests/e2e/design-receipt-plan.spec.ts.

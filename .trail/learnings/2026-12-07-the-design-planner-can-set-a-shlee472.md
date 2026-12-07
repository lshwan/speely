---
title: "The design planner can set a widget's measure, receipt rows and receipt total, and sees their current values"
author: Shlee472
date: 2026-12-07
branch: lshwan/u5-planner
cost: { minutes: 14, tokens: 212679 }
id: l-1f0cffbf
scope: repo
status: active
replaces: l-b211427d
src: agent
touches:
  - domain/design-plan.ts
  - tests/domain/design-generation.test.ts
  - app/design/WidgetInspector.tsx
  - domain/design-generation.ts
  - domain/json-grammar.ts
  - domain/widget-figures.ts
  - tests/domain/design-grammar.test.ts
  - tests/e2e/design-receipt-plan.spec.ts
---

## Decided
- Q9 follow-up (2026-12-07): 다이어리 꾸미기 sets the optional widget fields through setWidgetMeasure / setWidgetRowLimit / setWidgetTotalScope (style-action shape: index, value, widget:null). New and replaced widgets may carry the fields too.
- The grammar offers each op only on indexes whose kind reads that field (one domain table, also used by the inspector): measure on total/bars/calendar, rowLimit and totalScope on receipt.
- The planner input now shows each widget's resolved values (defaults filled) on kinds that read them, so "3줄 더" can add to what is shown. This deliberately changed the planner input; P16 needs a staging re-run.
- Out-of-range values are refused (DesignPlanError); a field on a kind that never reads it is dropped from a full widget (a kind-change replacement copies current fields), but refused on an explicit set op.
- A same-kind replacement that only restates the shown value keeps the original's stored shape (unset stays unset), so older apps can still save untouched widgets.

## Tried and ruled out
- Showing only explicitly set fields and stating defaults in the prompt: a 0.6B model doing arithmetic from a default in the system prompt is less reliable than seeing rowLimit:8.

## Watch out
- replaceWidget must compare against the widget as the plan has already changed it, not the original document, or an earlier set op on the same index is silently undone.
- The action array is capped at 12; tests adding actions to the "every kind" case hit it.
- Older apps reject a widget carrying these keys; release order is server first, then the app.

In the code: domain/design-plan.ts (definitionFields, definedWidget, withDefinitionKept, shownDefinition, designPlanGrammar), domain/widget-figures.ts (widgetDefinitionKinds), domain/json-grammar.ts (jsonIntegers), tests/domain/design-generation.test.ts, tests/domain/design-grammar.test.ts, tests/e2e/design-receipt-plan.spec.ts.

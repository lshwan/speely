---
title: "A diary widget's measure, receipt rows and receipt total are optional fields read with defaults; a same-kind planner replacement keeps them, and older apps can…"
author: Shlee472
date: 2026-12-07
branch: lshwan/design-u5
cost: { minutes: 1, tokens: 3176 }
id: l-b211427d
scope: repo
status: active
replaces: l-f30262f0
src: agent
touches:
  - domain/contracts.ts
  - domain/widget-figures.ts
  - domain/design-plan.ts
  - app/design/WidgetBody.tsx
  - app/design/WidgetInspector.tsx
  - tests/domain/widget-figures.test.ts
  - tests/domain/design-generation.test.ts
---

## Decided
- Q9 (2026-12-07): `measure` (sum|count), `rowLimit` (1–20) and `totalScope` (period|listed) are optional widget fields; one domain resolver fills the old figures (sum, 8, period). Optional, not zod defaults, so stored documents keep their shape.
- Labels say what each number is: a scope line from the query, and "기간 전체 N건 합계" / "위 N줄 합계" on the receipt. An unloaded shared category reads '공유 분류'.
- The planner never sees the fields (currentDesign strips them; a test pins the input byte-identical), so P16 is unchanged. A same-kind replaceWidget keeps them; a kind change drops them.
- User decision (2026-12-07): an older installed app may be unable to save a dashboard that uses the new fields; no compatibility shim. Release order: server first, then the app.
- Follow-up unit U5-PLANNER: let 다이어리 꾸미기 set the fields (grammar op, applyDesignPlan branch, one prompt line, currentDesign showing them only when set). It changes the planner prompt, so it needs a P16 staging re-run.

## Tried and ruled out
- `.default()` on the fields: the server's save parse would write them into every document.

## Watch out
- Older apps parse save and draft payloads strictly, so they reject a widget carrying these keys; a new app against an older server gets 400 on save.
- A custom range's scope label omits the year when it matches the viewer's current Seoul year, so tests pass today's date explicitly.

In the code: domain/contracts.ts (widgetFields), domain/widget-figures.ts, domain/design-plan.ts (currentDesign, withDefinitionKept), app/design/WidgetBody.tsx, app/design/WidgetInspector.tsx, tests/domain/widget-figures.test.ts, tests/domain/design-generation.test.ts.

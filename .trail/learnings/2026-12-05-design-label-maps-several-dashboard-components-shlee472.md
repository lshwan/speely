---
title: "Design label maps several dashboard components share live in domain, not in a component or app module"
author: Shlee472
date: 2026-12-05
branch: lshwan/render-dashboard
cost: { minutes: 8, tokens: 156087 }
id: l-63f1293b
scope: repo
status: active
src: agent
touches:
  - app/App.tsx
  - app/design/DesignConflictPanel.tsx
  - app/design/DesignPromptBar.tsx
  - app/design/DesignToolbar.tsx
  - app/design/GeneratedDesignReview.tsx
  - app/design/WidgetGrid.tsx
  - app/design/WidgetInspector.tsx
  - app/design/useDiaryDesign.ts
  - domain/contracts.ts
  - domain/design-labels.ts
---

## Decided
The theme and font display names (Korean) are read by three dashboard components (conflict panel, generated-design review, toolbar), so they moved out of App into a small domain module. Labels only one component reads (widget kinds) stay local to that component. The widget-count limit became one exported constant beside the dashboard schema that enforces it, read by the toolbar and App's chat handler.

## Tried and ruled out
An app/ kebab-case module for the labels: components may import only components, hooks, domain, react and lucide, so check:architecture refuses it. Exporting them from one component file for the others to import: it couples sibling panels to the toolbar for constants.

## Watch out
The dashboard inspector is still returned as PageView.aside from App, not rendered inside the dashboard's main content (the axe landmark rule); the extracted WidgetInspector takes the inspector ref as a React 19 ref prop.

In the code: domain/design-labels.ts, domain/contracts.ts dashboardWidgetLimit, app/design/{DesignConflictPanel,GeneratedDesignReview,DesignPromptBar,DesignToolbar,WidgetGrid,WidgetInspector}.tsx, app/App.tsx renderDashboard.

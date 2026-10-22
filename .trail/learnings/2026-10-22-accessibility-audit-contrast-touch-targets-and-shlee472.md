---
title: "Accessibility audit: contrast, touch targets and the axe e2e spec"
author: Shlee472
date: 2026-10-22
branch: lshwan/a11y-store
cost: { minutes: 49, tokens: 292898 }
touches:
  - package-lock.json
  - package.json
  - tests/e2e/accessibility.spec.ts
  - tests/e2e/helpers/ledger-views.ts
  - app/App.tsx
  - app/import/ImportDialog.tsx
  - app/style.css
  - infra/README.md
  - infra/network.tf
  - infra/variables.tf
---

## Decided
- tests/e2e/accessibility.spec.ts runs axe (@axe-core/playwright, WCAG 2.x A/AA + best-practice) on every screen in both projects. On mobile it also requires 44px targets for every control (a checkbox or radio is measured by its label). On desktop it requires no horizontal scroll at 640px and 320px (200%/400% zoom of 1280).
- The 44px rule lives in app/style.css under `@media (pointer:coarse), (max-width:700px)`. Desktop with a fine pointer relies on WCAG 2.2's 24px rule, which axe's target-size rule checks.
- Text contrast was fixed across the whole stylesheet: every `color:` below 4.5:1 against ANY light background in style.css (plus the theme canvases --canvas #fff1ed/#edf1e8/#e3e7eb) was darkened in hue. Decorative glyphs were left alone: .brand span, .empty-state>span, .category-icon, .paper-sample>span.
- Diary themes are audited by swapping the theme-* class on .app. Themes only change --canvas.

## Tried and ruled out
- Fixing only the colours axe reported on the rendered screens: states the spec never rendered (empty ledger, banners, gauges, group-category rows) kept failing.

## Watch out
- axe reports very short text ("일", "원") as `incomplete`, not as violations. The spec fails on incomplete color-contrast nodes whose measured ratio is below the expected ratio.
- Opening the widget inspector adds a second <aside>, so both asides need aria-labels (axe landmark-unique).
- Hash links (#recover=, #verify=) are cleared from the address on mount. Go to about:blank first, then to the hash URL; don't reload.
- At 44px, the widget edit toolbar would cover widget titles on narrow screens. It is position:static there.
- Running core.spec alongside other specs gives mobile timeouts from the registration rate limit; they pass alone.

---
title: "Accessibility audit: contrast, touch targets, widget ink and the axe e2e spec"
author: Shlee472
date: 2026-10-23
branch: lshwan/a11y-store
cost: { minutes: 120, tokens: 2317 }
touches:
  - package.json
  - tests/e2e/accessibility.spec.ts
  - app/App.tsx
  - app/import/ImportDialog.tsx
  - app/style.css
  - domain/widget-ink.ts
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
- Widget backgrounds are any #rrggbb (inspector colour input, Jev setWidgetColor). domain/widget-ink.ts picks the ink: the tuned greys on light backgrounds, black or white otherwise. Elements with their own background inside a widget (gauge circle, calendar today badge, widget-tools buttons and their svg icons) get their ink back at higher specificity.
- axe checks neither non-text contrast nor obscured focus. The spec checks field border contrast, the focus-ring offset on painted widgets, and elementFromPoint at the focused tool button's centre.
- Chrome does not scroll a focused control that is already in the viewport, even under a fixed sheet and even with scroll-padding. App.tsx scrolls widget tools out from under the inspector on focus, and again in a layout effect when the selection or widget order changes, since those move no focus.
- Focusing with element.focus() after a mouse click does not match :focus-visible. Use Tab/Shift+Tab when a test asserts on focus styling.

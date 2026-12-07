---
title: "A layout that fits on the Mac can overflow in CI's Linux fonts; reproduce it with a Linux browser server, not by swapping fonts locally"
author: Shlee472
date: 2026-12-07
branch: lshwan/design-u5-edit-chrome
cost: { minutes: 10, tokens: 52176 }
id: l-27deb6cc
scope: repo
status: active
src: agent
touches:
  - app/styles/import.css
  - tests/e2e/responsive-diary.spec.ts
---

## Decided
- CI's browser-e2e runs Chromium on the default ubuntu-24.04 runner, so system-ui and sans-serif resolve to different, wider fonts than on macOS. The import dialog's large-text reflow check (responsive-diary) failed there by 2–4px after the body moved to the system Korean stack, and passed on the Mac.
- To reproduce: run `mcr.microsoft.com/playwright:v<installed version>-noble` with `npx playwright@<version> run-server --port 3999 --host 0.0.0.0`. Point a throwaway copy of the spec at it with `test.use({ connectOptions: { wsEndpoint: 'ws://127.0.0.1:3999/', exposeNetwork: '<loopback>' } })`. The local e2e servers stay on the Mac, and exposeNetwork tunnels the loopback traffic.
- Fix the layout, not the assertion. The manual-entry action row (two nowrap buttons in an `auto 1fr` grid) became a wrapping flex row, so doubled text moves the buttons onto two lines instead of past the dialog edge.

## Tried and ruled out
- Forcing Verdana or 'DejaVu Sans' on every element on the Mac: it did not reproduce, because the Linux glyph metrics and fallbacks differ.

## Watch out
- On dev, the same check passed at 321 against a limit of 321, so any font change could tip it. Nowrap buttons side by side in a phone-width dialog are the usual cause.

In the code: app/styles/import.css (.import-action-row), tests/e2e/responsive-diary.spec.ts.

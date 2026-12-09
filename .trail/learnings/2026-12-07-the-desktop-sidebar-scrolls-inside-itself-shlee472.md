---
title: "The desktop sidebar scrolls inside itself in frames shorter than its content, and tightens on landscape phones"
author: Shlee472
date: 2026-12-07
branch: lshwan/landscape-nav
cost: { minutes: 13, tokens: 135990 }
id: l-a71a253e
scope: repo
status: active
src: agent
touches:
  - DESIGN.md
  - tests/e2e/app-shell.spec.ts
  - app/styles/shell.css
---

## Decided
- A landscape phone (844x390) keeps the desktop sidebar (wider than 700px) rather than switching to the bottom tab bar: the tab bar would take 72px of a 390px frame, and every page's own 700px rules key on width, so a height-triggered tab bar would mix layouts.
- Below 742px tall the sidebar scrolls inside itself (overflow-y auto, overscroll contained), so 설정, 로그아웃 and the user row are never clipped. At 500px and shorter its top padding, brand and select margins, tab gap and tab padding tighten so all five page tabs fit in the frame unscrolled.

## Tried and ruled out
- overflow-y auto at every desktop size: the sidebar's scrollHeight is 774px (742px of rows plus 32px bottom padding), so 1024x768 would get a 6px scroll and a visible scrollbar on classic-scrollbar platforms. The threshold sits at 741px, where only padding was clipped before.

## Watch out
- 742px is the measured end of the sidebar's last row. Adding a row or spacing to the sidebar moves it: remeasure and move the max-height breakpoint (DESIGN.md lists it).
- Playwright click() and Tab focus both scroll the sidebar to their target, so reachability alone does not prove the tabs fit unscrolled; the e2e resets the sidebar's scroll and asserts the last tab is in the viewport before clicking.

In the code: app/styles/shell.css (the max-height 741px and 500px blocks), tests/e2e/app-shell.spec.ts ("every destination stays reachable by tap and keyboard in short frames"), DESIGN.md breakpoints.

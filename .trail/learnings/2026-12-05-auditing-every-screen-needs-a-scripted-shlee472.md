---
title: "Auditing every screen needs a scripted walk, because pages are React state and the detector only reaches URLs"
author: Shlee472
date: 2026-12-05
branch: lshwan/design-audit
cost: { minutes: 37, tokens: 265709 }
id: l-04e7c6c5
scope: repo
status: active
src: agent
touches:
  - docs/design/audit-2026-12.md
  - scripts/review/impeccable-detect.ts
---

## Decided
- The December 2026 design audit (docs/design/audit-2026-12.md) captured 21 states at 390x844, 1024x768 and 1440x900 with a scratchpad Playwright walk against a throwaway API/Vite pair, measuring scroll heights, explanatory sentences and font sizes, and injecting Impeccable's detector bundle into each state. `npm run design:detect` alone reaches only the entry URL, since pages (dashboard, transactions, review, share, chat, settings) and the import dialog's steps are React state, not routes.
- Critique Assessment A ran as one isolated subagent; detector output stayed in a file the parent read only after A returned (the user capped concurrent sessions).

## Tried and ruled out
- Inline `page.evaluate(fn)` from a tsx script: esbuild injects `__name`, which is undefined in the page. Define `window.__name = f => f` in an init script.

## Watch out
- A fresh visitor lands on the sign-up form ("우리의 첫 페이지"); the login form needs the "이미 계정이 있나요? 로그인" toggle. A regex on "만들" hits the submit button "내 가계부 만들기" instead.
- In modal states the detector scans the whole document, so the dashboard behind the scrim inflates counts; measure modal text inside `section.modal`.
- Unset SPEELY_STAGING_* keys when starting the throwaway servers. Table import works without Jev: "표 구조 확인", uncheck the Jev category box, then map columns by hand.
- In the code: scripts/review/impeccable-detect.ts (offMachineBlockingProxy), .claude/skills/impeccable/detector/. The capture and seed scripts are archived in the ignored reports/impeccable/audit-2026-12/.

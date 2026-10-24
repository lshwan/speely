---
title: Labelled Playwright runs and adb overrides in staging steps
author: Shlee472
date: 2026-10-24
branch: lshwan/fold-shapes
cost: { minutes: 8, tokens: 37794 }
touches:
  - docs/process/environments.md
  - infra/README.md
  - infra/scripts/staging/steps.sh
  - playwright.acceptance-phone.config.ts
  - tests/acceptance/README.md
  - tests/acceptance/coverage-map.md
  - tests/acceptance/helpers/kept-accounts.ts
  - tests/tooling/acceptance-test-logs.test.ts
  - tests/tooling/staging-acceptance-step.test.ts
  - tests/tooling/staging-upgrade-seed.test.ts
---

## Decided
- Two Playwright runs in one step need separate outputDir as well as separate JSON reports: Playwright empties outputDir at start, so the second run deletes the first's failure attachments (phone screencaps). acceptanceOutputDirectory (tests/acceptance/helpers/kept-accounts.ts) derives it from SPEELY_ACCEPTANCE_RUN_LABEL.
- State a step puts on the phone that outlives the run (a `cmd device_state state` override) is released from an EXIT trap in the step's own subshell, with `trap 'exit 143' TERM` / `trap 'exit 130' INT` there: subshells don't inherit run_phase's TERM trap, and a default-disposition signal skips EXIT traps.
## Watch out
- To test an interrupt in a bash-3.2 step test, there is no BASHPID: signal `$PPID` and its parent from `sh -c` to mimic a group TERM.
- releaseShape ignores only "Can't find service: device_state"; any other reset failure fails the step.

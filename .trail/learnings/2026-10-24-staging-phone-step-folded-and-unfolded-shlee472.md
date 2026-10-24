---
title: "Staging phone step: folded and unfolded passes on the Fold"
author: Shlee472
date: 2026-10-24
branch: lshwan/fold-shapes
cost: { minutes: 8, tokens: 155641 }
touches:
  - docs/process/environments.md
  - infra/README.md
  - infra/scripts/staging/steps.sh
  - tests/acceptance/README.md
  - tests/acceptance/coverage-map.md
  - tests/tooling/acceptance-test-logs.test.ts
  - tests/tooling/staging-acceptance-step.test.ts
  - scripts/device/android/phone-shape.ts
  - scripts/device/android/set-phone-shape.ts
  - tests/tooling/phone-shape.test.ts
---

## Decided
- step_phone (infra/scripts/staging/steps.sh) builds and installs once, then runs the phone cases per shape (folded, then unfolded) with SPEELY_ACCEPTANCE_RUN_LABEL=<shape>, so reports are reports/acceptance-phone-results-<shape>.json and the case tracer's keys carry the shape with no tracer change.
- Shape is confirmed from `adb shell wm size` physical size by aspect ratio (cover screen >= 1.8 → folded, inner <= 1.6 → unfolded), in scripts/device/android/phone-shape.ts; set-phone-shape.ts (ensure|check|release) is the entry point. A pass is re-checked after it ends.
- ensure tries `cmd device_state state <id>` first, then releases any override and asks the operator (Korean + English), polling up to 300s. Staging phases run with stdin at /dev/null, so waiting is polling, never a prompt.
- A case failure in one pass still runs the other; an unconfirmed shape fails the step at once (after release).
## Tried and ruled out
- Trusting the requested device_state as the shape: the brief requires what the device reports.
## Watch out
- A `wm size` Override hides the active panel: read as unreadable, not as a shape.
- Not yet proven on the real SM-F971N that wm size physical follows the active panel, or that device_state overrides take; the first staging run must confirm.
- The upgrade rehearsal's phone cases (seed, [P18]) still run in whichever shape the phone is in.

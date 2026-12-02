---
title: Staging phone step runs one pass only on a phone that lists its device states and none is a fold
author: Shlee472
date: 2026-12-02
branch: lshwan/phone-shape-optional
cost: { minutes: 14, tokens: 199628 }
id: l-3b436b31
scope: repo
status: active
src: agent
touches:
  - tests/tooling/staging-acceptance-step.test.ts
  - tests/tooling/exploratory-harness.test.ts
  - scripts/device/android/phone-shape.ts
  - infra/scripts/staging/steps.sh
---

## Decided
- A test phone that cannot fold (the Galaxy S24, when the Fold is unavailable) runs every phone case once, labelled `one-shape`. The step says so before the pass and in its pass line, and the run's last line reads "the phone cases ran in one shape (the test phone cannot fold): folded/unfolded layouts not covered". Such a run still passes when its cases pass.
- "Cannot fold" is positive evidence only: `cmd device_state print-states` lists states and the blind harness's `foldStates` parser finds no folded and fully open pair among them. On Android 12+ a phone that cannot fold lists a single DEFAULT state.
- The blind session reads the same states through the same function and still treats a missing service as unsupported, because adb cannot fold such a phone either way.

## Tried and ruled out
- Treating "Can't find service: device_state" (or any print-states failure) as "cannot fold", the way the blind harness used to. A Fold without the service would then silently lose its second pass and still end the run as a pass. Such a phone keeps both passes, and the operator prompt decides the shape as before.
- Deciding by model name or serial.

## Watch out
- Not covered: a Fold that has the service but names its states in a way `foldStates` doesn't match still reads as one shape and runs one pass.
- The first Fold run after this change must show two passes (fold-support answers `foldable`). If the SM-F971N reads as one shape, the run passes with both layouts uncovered.
- Shell tests that stub `npx` must answer `fold-support` on stdout and write their CALL lines to stderr, because the step captures that answer with `$(…)`.

In the code: scripts/device/android/phone-shape.ts (readDeviceStates, hasOneShape, readFoldStates), `set-phone-shape.ts fold-support`, infra/scripts/staging/steps.sh (step_phone, run_phone_one_shape), common.sh (phone_one_shape_file, phone_one_shape_note), run.sh last lines.

---
title: Staging phone step runs one pass only on a phone that lists its device states and none is a fold
author: Shlee472
date: 2026-12-04
branch: lshwan/phone-shape-optional
cost: { minutes: 4, tokens: 220538 }
id: l-1f412682
scope: repo
status: active
replaces: l-3b436b31
src: agent
touches:
  - docs/process/environments.md
  - infra/README.md
  - infra/scripts/staging/common.sh
  - infra/scripts/staging/run.sh
  - infra/scripts/staging/steps.sh
  - scripts/device/android/phone-shape.ts
  - scripts/device/android/set-phone-shape.ts
  - scripts/device/exploratory/android-phone-setup.ts
  - tests/acceptance/README.md
  - tests/acceptance/coverage-map.md
---

## Decided
- A test phone that cannot fold (e.g. the Galaxy S24, when the Fold is unavailable) runs every phone case once, labelled `one-shape`. The step and the run's last line say "folded/unfolded layouts not covered", and the run still passes when its cases pass.
- The step reads the phone's states with `cmd device_state print-states`. A listing of states with no folded and fully open pair among them means one shape. A phone with no device-state service gets two passes, and the operator fold prompt decides the shape. A listing that names no state, empty or unparseable, fails the step before any phone case runs.
- The blind session reads all three non-foldable cases as "adb cannot fold", since it has no state id to ask for.

## Tried and ruled out
- Treating a missing service, or any print-states output, as "cannot fold". A Fold would then silently lose its second pass and still pass.
- Deciding by model name or serial.

## Watch out
- A Fold that has the service but names its states in a way `foldStates` doesn't match still reads as one shape. The first Fold run after this change must show two passes.
- Shell tests that stub `npx` must answer `fold-support` on stdout and write their CALL lines to stderr, because the step captures that answer with `$(…)`.

In the code: scripts/device/android/phone-shape.ts (readDeviceStates, foldSupport, readFoldStates), android-readings.ts listedDeviceStates, `set-phone-shape.ts fold-support`, infra/scripts/staging/steps.sh (step_phone, run_phone_one_shape), common.sh phone_one_shape_note.

---
title: Staging pre-create JDK and phone checks run only when the step range builds the Android app
author: Shlee472
date: 2026-12-05
branch: lshwan/staging-followup
cost: { minutes: 16, tokens: 149064 }
id: l-5c6dde8b
scope: repo
status: active
src: agent
touches:
  - scripts/build/android-build-jdk-check.ts
  - scripts/build/android-build-jdk.ts
  - docs/process/environments.md
  - infra/README.md
  - infra/scripts/staging.sh
  - infra/scripts/staging/run.sh
  - tests/tooling/android-build-jdk.test.ts
  - tests/tooling/staging-pre-create-checks.test.ts
---

## Decided
`staging.sh check --from STEP` runs the JDK and test-phone pre-create checks only when the range from STEP holds a step that builds the Android app and installs it on the phone (previous, phone); otherwise it prints that both were skipped and why. `run` always starts at the first step, so it always checks. A refusal prints the tool's own actionable line; the shell's last line only names the check that refused and the consequence ("Nothing was created." / "No step ran."). JDK candidates, in order: JAVA_HOME, Android Studio's bundled JBR (known to work with the build), then what `/usr/libexec/java_home -v 21` names.

## Watch out
`java_home -v 21` prints some other JDK (e.g. Zulu 17) and exits 0 when no 21 is installed, so its answer is only a candidate: the release file still decides. Adding a step that builds or installs the Android app means adding it to `phone_build_steps` next to `check_steps` in staging.sh, or `check --from` that step skips the checks. Shell tests read both arrays from staging.sh rather than copying them.

In the code: phone_build_steps in infra/scripts/staging.sh, range_builds_phone_app and check_phone_build_inputs in infra/scripts/staging/run.sh, androidBuildJdkSources in scripts/build/android-build-jdk.ts.

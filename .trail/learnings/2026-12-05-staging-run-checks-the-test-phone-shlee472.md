---
title: "Staging run checks the test phone's app and the Android build JDK before it creates anything"
author: Shlee472
date: 2026-12-05
branch: lshwan/staging-preflight
cost: { minutes: 17, tokens: 199548 }
id: l-00d706c2
scope: repo
status: active
src: agent
touches:
  - scripts/build/staging-test-phone-check.ts
  - docs/process/environments.md
  - infra/scripts/staging/common.sh
  - infra/scripts/staging/down.sh
  - infra/scripts/staging/run.sh
  - tests/tooling/staging-pre-create-checks.test.ts
  - infra/README.md
  - infra/scripts/staging.sh
  - infra/scripts/staging/upgrade.sh
  - scripts/build/acceptance-android.ts
---

## Decided
`staging.sh run` (and `check`, before its first step and before gcloud setup) refuses before up when the test phone holds a Speely app built for a non-staging origin, or when no JDK fits Gradle. Two runs on 2026-12-05 billed a full up (~11 min plus teardown) then failed on exactly these. The Android builds run on a JDK the repo picks itself (shell JAVA_HOME if Java 21-23, else Android Studio's bundled JBR) instead of only refusing: the shell's JDK 17 broke Capacitor ("invalid source release: 21").

## Tried and ruled out
Reading the staging origin with `staging_origin` in the pre-create check: `staging_domain` is set only by `prepare_staging_run` (in up, after the check), so under `set -u` the substitution died inside `$(…)` and the phone tool got an empty origin and refused every phone. The check reads the domain from staging.tfvars instead.

## Watch out
The accepted JDK range ends at 23 because Gradle 8.11.1 runs on Java 23 at most; bump the constant with the Gradle wrapper. The guard still never uninstalls: a leftover beta-origin build on the test phone must be removed by hand.

In the code: scripts/build/android-build-jdk.ts (path and range, once), scripts/build/android-build-jdk-check.ts, check_phone_build_inputs in infra/scripts/staging/run.sh, staging_domain_from_tfvars in common.sh.

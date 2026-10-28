---
title: "iOS idle stall: reveal scroll ruled out; experiment switch for the auth hints"
author: Shlee472
date: 2026-10-28
branch: lshwan/ios-auth-stall-trigger
cost: { minutes: 1, tokens: 1565 }
touches:
  - scripts/build/suite-auth-fields-plugin.ts
  - docs/validation/ios-validation.md
---

## Decided
- Reveal scroll is not the trigger. After PR #92 (raiseAuthForm), in reports/ios-suite/1793203995416, 1793213593000, 1793219889378 the auth fields still stall at 10/279 focuses (3.6%; non-auth fields 0/~140), and email focuses with fieldShift +5 (no reveal scroll) stalled 2 of ~30. Name now shifts +90 (the drag over-raises it) and still stalls.
- keyboardTop 852 / doneTop 808 at focus means only the accessory bar is up (software keyboard not shown yet); stalled and non-stalled openings split the same way between 852 and 561, so the presentation layout does not separate them either.
- The remaining auth-only difference is the inputs' hints (autocomplete nickname/email/new|current-password, type=email). QuickType predictions, autocorrection, the prediction bar and password AutoFill were already off in quietKeyboard before this.
- Experiment switch, not a fix: `ios-suite.ts --experiment bare-auth-fields` (Vite plugin scripts/build/suite-auth-fields-plugin.ts strips the hints in the native-debug build only; type=password stays because tests query SecureTextField) and `--experiment form-autofill-off` (com.apple.WebUI AutoFillFromAddressBook/AutoFillCreditCardData=false). Experiment runs skip the same-commit record. Protocol and decision rule: docs/validation/ios-validation.md (3 runs per variant; <=1 auth stall start = trigger, >=4 = not).

## Tried and ruled out
- Pulling preference key names from `strings` over the whole simulator dyld cache: too slow (minutes, GBs). `grep -a -o -E '<key regex>'` on ~/Library/Developer/CoreSimulator/Caches/dyld/<build>/<runtime>/dyld_sim_shared_cache_arm64 answers in seconds; that is how AutoFillFromAddressBook/AutoFillCreditCardData were confirmed for iOS 18.3.

## Watch out
- The plugin's source is in webSourceHashes, so the web-build evidence of every build (Android APK included) changes once; fixtures listing web sources (web-build-evidence.test.ts, staging-same-commit-gate.test.ts) must list it too.
- A bare-auth-fields run leaves the bare bundle in ios/App/App/public until the next suite build; it is a loopback debug bundle either way, never a release.
- Count only stall starts on Tap "이름"/"이메일"/"비밀번호" per launch; one select-menu stall in the three runs is outside this experiment.

---
title: Regenerating ios/App/Podfile.lock without the native framework build
author: Shlee472
date: 2026-10-24
branch: lshwan/podfile-lock
cost: { minutes: 2, tokens: 54517 }
touches:
  - ios/App/Podfile.lock
  - tests/tooling/podfile-lock.test.ts
  - scripts/build/verify-native-ios-ready.py
---

## Decided
- PODFILE CHECKSUM in ios/App/Podfile.lock is the SHA-1 of ios/App/Podfile. Any Podfile edit must ship with a regenerated lock, or every iOS build's pod install dirties the tree and the staging same-commit gate can never record an iOS pass.
- tests/tooling/podfile-lock.test.ts asserts lock checksum == sha1(Podfile).
- To regenerate the lock cheaply, run real `pod install` on a scratch mirror: the tracked ios/App files, with node_modules symlinked and scripts/build/verify-native-ios-ready.py stubbed to exit 0. Then copy back only Podfile.lock. The lock bytes don't depend on the guard.

## Tried and ruled out
- Running `pod install` in the worktree directly. The Podfile post_install guard raises unless .cache/native-ios-ready exists (prepare-native-ios.py, a long native llama build), and the raise happens before CocoaPods writes the lockfile.

## Watch out
- Don't use `git stash` for quick negative test checks. The stash stack is shared across worktrees. Overwrite the file with `git show HEAD:<path> > <path>` and restore from a saved copy instead.

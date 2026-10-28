---
title: "Previous-release native Android libraries: carry verified outputs only"
author: Shlee472
date: 2026-10-28
branch: lshwan/staging-previous-native-cache
cost: { minutes: 6, tokens: 97654 }
touches:
  - infra/README.md
  - infra/scripts/staging/upgrade.sh
  - tests/tooling/staging-upgrade.test.ts
---

## Decided
- prepare_previous_release_tree (infra/scripts/staging/upgrade.sh) carries only `.cache/native-android-ready/manifest.json` and `jni/` into the previous-release tree: the libraries an earlier preparation of the same commit left (moved aside before the tree is wiped), else the main checkout's. The previous release's own frozen prepare-native-android.py reuses them if they verify against its inputs. Staging runs that release's own verify-native-android-ready.py in the tree right after the carry and deletes the carried directory when it fails, so a rebuild starts from empty.
- `.cache/private-native-android` is never copied: its CMakeCache.txt records the checkout it was configured in, and CMake refuses a cache whose directory or source differs ("The current CMakeCache.txt directory ... is different").
## Tried and ruled out
- Copying both caches whole with cp -R: when verification fails the old release rebuilds, and the copied CMake cache aborts the build (staging run on 1a7f278, previous 05775ef).
- Treating the failed verification as a bug: verify-native-android-ready.py hashes the whole package-lock.json among its inputs. 05775ef and the main checkout's 181bf2f-era manifest differ only in the lockfile (the native dep @cantoo/capacitor-llama 0.1.6 has the same integrity). That makes the check coarse, but it fails closed, and it is frozen in the old commit. Do not forge a manifest.
## Watch out
- Do not carry prepare.lock or manifest.pending.json. run_within stops a timed-out job with SIGTERM, which skips Python's finally, so a lock can survive, and the old prepare refuses to start while one exists.
- The first rebuild clones capacitor-llama from GitHub into the tree's own .cache (it is not copied).
- Keep the post-carry verify. A rebuild over carried files overwrites only its own library names, so an extra or renamed file from the checkout stays behind. The old prepare's final verify then fails as "unexpected", and does so on every run after a full rebuild.

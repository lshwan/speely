# Native privacy build experiment

`rn-log-before.json` is the exact logger implementation from
[cantoo-scribe/capacitor-llama v0.1.6](https://github.com/cantoo-scribe/capacitor-llama/blob/7e356802875add2a88a86c620293ccfe2d2e537d/cpp/rn-llama.cpp).
It is used as a fail-closed replacement anchor, not a production library.
The upstream C++ license is included here.

Run `npx tsx scripts/build-private-native-android.ts` with Android SDK CMake
3.22.1 and NDK 26.1.10909125 installed. `ANDROID_HOME`, `SPEELY_CMAKE` and
`SPEELY_NDK` can select explicit local tool paths. The script checks the clean
upstream commit, copies source into `.cache/private-native-android`, disables
the native diagnostic payload sinks, and builds both ARM64 CPU variants with
16 KiB linker alignment. It uses two compiler jobs.

This is currently **build-only**. It does not copy binaries into node_modules,
install an APK, change the user's phone, or establish a production privacy
claim. All build outputs stay ignored. Do not run a second instance while the
first build is active. Runtime inference, log canaries, binary alignment,
x86_64/iOS coverage and reproducible app-build integration remain necessary.

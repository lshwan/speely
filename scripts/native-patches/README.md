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

After the build process exits successfully, run
`python3 scripts/verify-private-native-android.py` to verify both ARM64 artifacts,
source hashes, 16 KiB ELF alignment and JNI exports against the installed upstream
libraries. Then set `JAVA_HOME` to the Android Studio JBR and run
`python3 scripts/package-private-native-android.py`. It uses an explicit Gradle
init script to package only these ARM64 candidates without replacing the
node_modules libraries. The result is
`.cache/private-native-android/speely-privacy-experiment.apk`.

This APK reuses existing web assets and their test API configuration; it is not
a user beta build. Check the packaging command's exit code and report, then use
only a project-owned emulator. The NativeLogPrivacyTest and NativeBatchReuseTest
instrumentation classes require the verified default model and synthetic fixture
from prepare-native-batch-probe.ts. Read implementation-progress.md for baseline
failures, candidate results and remaining validation.

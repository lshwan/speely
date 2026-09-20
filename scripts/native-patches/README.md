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

The low-level builder is **build-only**. It does not copy binaries into node_modules,
install an APK, change the user's phone, or establish a production privacy
claim. All build outputs stay ignored. Do not run a second instance while the
first build is active. Runtime inference, log canaries, binary alignment,
iOS, x86_64 runtime and additional ARM runtime coverage remain necessary.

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

## Normal Android builds

`python3 scripts/prepare-native-android.py` prepares ARM64 and x86_64, checks
JNI exports and 16 KiB alignment, strips copies, and writes a manifest containing
all three libraries and their build-input hashes. Android native-debug.ts and
native-release.ts invoke this preparation automatically. An unchanged valid
manifest returns immediately; incremental CMake builds retain source timestamps.
For a standalone low-level x86 build, set `SPEELY_NATIVE_ABI=x86_64`.

Normal Gradle builds always use `.cache/native-android-ready/jni` and execute
verify-native-android-ready.py before app/library preBuild. Missing, changed or
incomplete artifacts fail the build; upstream prebuilt JNI is not a fallback.
Run `python3 scripts/test-native-android-gate.py` to exercise the actual guard
with one valid control and five isolated tamper/missing-input cases.

The CI Android job installs the pinned SDK compiler tools, caches prepared
artifacts without active lock files, and runs the same guard checks. Remote CI
has not been executed locally. Prepare all normal artifacts before running the
optional ARM64-only experimental packager above, because the normal Gradle guard
still applies. No preparation script installs an APK on a device.

## Isolated iOS compilation

On macOS with Xcode, run `npx tsx scripts/build-private-native-ios.ts`.
The default is a simulator ARM64 framework; `SPEELY_IOS_NATIVE_SLICE` also
accepts `simulator-universal` and `device-arm64`. `SPEELY_IOS_CMAKE` can select
CMake. The builder checks the same pinned upstream source and exact logger
anchor, silences native logging at model initialization, and records binary
and patched-source hashes under `.cache/private-native-ios`.

Only the default simulator ARM64 compilation has been verified with Xcode
16.2 and CMake 3.31.1. This is not a packaged XCFramework: full headers and
Metal resources, wrapper logging review, app integration, runtime inference
and log regression tests remain pending. It does not replace the installed
iOS framework. Do not run multiple instances against the shared source tree.

# Native privacy build experiment

`rn-log-before.json` is the exact logger implementation from
[cantoo-scribe/capacitor-llama v0.1.6](https://github.com/cantoo-scribe/capacitor-llama/blob/7e356802875add2a88a86c620293ccfe2d2e537d/cpp/rn-llama.cpp).
It is used as a fail-closed replacement anchor, not a production library.
The upstream C++ license is included here.

Run `npx tsx scripts/build/build-private-native-android.ts` with Android SDK CMake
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
`python3 scripts/build/verify-private-native-android.py` to verify both ARM64 artifacts,
source hashes, 16 KiB ELF alignment and JNI exports against the installed upstream
libraries. Then set `JAVA_HOME` to the Android Studio JBR and run
`python3 scripts/build/package-private-native-android.py`. It uses an explicit Gradle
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

`python3 scripts/build/prepare-native-android.py` prepares ARM64 and x86_64, checks
JNI exports and 16 KiB alignment, strips copies, and writes a manifest containing
all three libraries and their build-input hashes. Android native-debug.ts and
native-release.ts invoke this preparation automatically. An unchanged valid
manifest returns immediately; incremental CMake builds retain source timestamps.
For a standalone low-level x86 build, set `SPEELY_NATIVE_ABI=x86_64`.

Normal Gradle builds always use `.cache/native-android-ready/jni` and execute
verify-native-android-ready.py before app/library preBuild. Missing, changed or
incomplete artifacts fail the build; upstream prebuilt JNI is not a fallback.
Run `python3 scripts/build/test-native-android-gate.py` to exercise the actual guard
with one valid control and five isolated tamper/missing-input cases.

The CI Android job installs the pinned SDK compiler tools, caches prepared
artifacts without active lock files, and runs the same guard checks. Remote CI
has not been executed locally. Prepare all normal artifacts before running the
optional ARM64-only experimental packager above, because the normal Gradle guard
still applies. No preparation script installs an APK on a device.

## Isolated iOS compilation

On macOS with Xcode, run `npx tsx scripts/build/build-private-native-ios.ts`.
The default is a simulator ARM64 framework; `SPEELY_IOS_NATIVE_SLICE` also
accepts `simulator-universal` and `device-arm64`. `SPEELY_IOS_CMAKE` can select
CMake. The builder checks the same pinned upstream source and exact logger
anchor, silences native logging at model initialization, and records binary
and patched-source hashes under `.cache/private-native-ios`.

The simulator and device ARM64 slices have been compiled with Xcode 16.2 and
CMake 3.31.1. The builder alone does not package an XCFramework or replace the
installed iOS framework. Do not run multiple instances against the shared source
tree. Packaging and the CPU runtime comparison are described below;
universal simulator builds and physical iPhone execution remain pending.

After that build, `python3 scripts/build/package-private-native-ios.py` copies the
upstream public headers and compiles the matching Metal source with the simulator
SDK (Metal 2.3, iOS 14 minimum) as `default.metallib`, then creates a simulator-only
XCFramework. Binary/source fingerprints and the Mach-O architecture/platform
are checked first. App dependencies are unchanged.

For the actual CPU runtime/log comparison, prepare the synthetic fixture with
`npx tsx experiments/native-probes/prepare-native-batch-probe.ts`, then run:

```
python3 experiments/native-probes/eval-ios-native-log.py baseline
python3 experiments/native-probes/eval-ios-native-log.py candidate
python3 experiments/native-probes/verify-ios-native-log.py
```

The baseline intentionally exits 1 when it finds the existing token leak; the
candidate and independent verifier must exit 0. The harness requires the
verified default model and an existing `Speely_Test_iOS18` simulator, compiles
the real Objective-C++ wrapper with each framework, and checks successful
inference plus stdout/stderr boundaries and input-leak markers. It restores a
simulator it booted to shutdown. Reports and raw logs remain ignored.

This does not exercise the app UI, Swift bridge, physical iPhone or GPU path.
The independent verifier requires successful loading of the compiled Metal
library and exact equality with the packaged resource. The original packaging
used an old resource filename; the source build fixed that simulator loading
error. This is not GPU inference validation: the probe still sets zero GPU layers.
Device kernels (including newer BF16/tensor capabilities) remain unverified.
The postinstall patcher now removes wrapper template/path/embedding payload
logs and callback forwarding, and makes both native log toggle directions
install silent llama/ggml callbacks. modelInfo suppresses parser logs before
opening a user-controlled path. Exact source anchors reject upstream drift.
`python3 scripts/build/test-ios-wrapper-patches.py` checks application, idempotence,
changed toggle code and a missing sink anchor in an isolated dependency fixture.

The runtime probe also exercises both toggle directions, actual native log
functions, the callback route and a missing modelInfo path. Baseline uses the
clean pinned upstream wrapper; candidate uses the patched installed wrapper.
Template/embedding payload removal is source-patch verified, not runtime
coverage of those APIs. Full error/crash-path coverage remains pending. A limited
real app UI integration flow is described below.

## Normal iOS builds

`python3 scripts/build/prepare-native-ios.py` builds and packages ARM64 simulator and
device slices, applies wrapper patches, combines the XCFramework and installs
it into the local dependency. It preserves the original upstream framework under
`.cache/native-ios-upstream` for regression controls. The low-level packager also
accepts `SPEELY_IOS_NATIVE_SLICE=device-arm64` for an isolated device package.

Native debug/release preparation calls this automatically for iOS. An unchanged
valid manifest returns immediately. A preparation lock prevents concurrent
writers; do not remove a lock without checking its owning process has ended.
Both CocoaPods installation and the generated library build phase execute
`python3 scripts/build/verify-native-ios-ready.py`. Missing/modified framework files,
resources, wrapper patches or build inputs fail closed. Reinstalling npm packages
therefore requires preparation before Xcode builds. There is no prebuilt fallback.
`python3 scripts/build/test-native-ios-gate.py` exercises a valid installation, five
missing/tampered cases and unreviewed-source packaging through real CLIs in
normal and optimized Python (14 checks). Production preparation/packaging/guard
checks use explicit exceptions, so `-O` and `PYTHONOPTIMIZE` cannot remove them.
Run the test harness itself without optimization; it rejects that mode rather
than allowing its test assertions to disappear.

Current prepared slices support physical iOS ARM64 and Apple Silicon simulators.
Intel simulator packaging remains pending. The app currently requests zero GPU
layers; source-built device Metal resources do not establish GPU/BF16/tensor
inference compatibility. No preparation script installs the app on a phone.

The simulator app integration check uses the actual Swift bridge and local GGUF:

```
SPEELY_IOS_SUITE=table-batch npx tsx scripts/device/ios/eval-ios.ts
SPEELY_IOS_SUITE=table-batch npx tsx scripts/device/ios/verify-ios-file.ts
python3 scripts/device/ios/verify-ios-installed-native.py
```

The UI selects the last two of 102 synthetic transactions, confirms columns,
requests native categories, saves and restarts. Independent verification checks
two persisted rows, 14,000 KRW, source identities and the installed model checksum.
The installed framework UUID must match the private build and differ from the
upstream control; Metal resource bytes must match exactly. This is not physical
iPhone, actual issuer-format or autonomous extraction accuracy qualification.

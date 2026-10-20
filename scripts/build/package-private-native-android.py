"""Package verified ARM64 candidates in an isolated debug APK; never install it."""

from pathlib import Path
import hashlib
import json
import os
import shutil
import subprocess
import sys
import zipfile

REPORT_PATH = Path('reports/private-native-android-experiment-apk.json')
VERIFICATION_REPORT_PATH = Path('reports/private-native-android-binary-verification.json')
BUILD_ROOT = Path('.cache/private-native-android').resolve()
STAGE = BUILD_ROOT / 'packaged-jni'
ABI = 'arm64-v8a'
BUILT_APK_PATH = 'android/app/build/outputs/apk/debug/app-debug.apk'
INIT_SCRIPT = """// Explicit experiment only; not loaded by normal app builds.
gradle.beforeProject { p ->
    p.afterEvaluate {
        if (p.path == ':cantoo-capacitor-llama') {
            def nativeDirectory = System.getenv('SPEELY_PRIVATE_NATIVE_LIBS')
            if (!nativeDirectory || !new File(nativeDirectory, 'arm64-v8a/libcapllama_jni_v8.so').isFile()) {
                throw new GradleException('Verified experimental libraries required')
            }
            p.android.sourceSets.main.jniLibs.setSrcDirs([nativeDirectory])
        }
    }
}
"""
SCOPE = (
    'ARM64-only experimental debug APK, unchanged prebuilt web assets; not installed, '
    'runtime/privacy qualified or production build integration'
)


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def strip_tool(ndk_path: str) -> Path:
    strip_tools = list((Path(ndk_path) / 'toolchains/llvm/prebuilt').glob('*/bin/llvm-strip'))
    assert len(strip_tools) == 1
    return strip_tools[0]


def stage_stripped_libraries(verified_libraries: list, strip: Path) -> dict:
    """Copy each verified library into the stage, strip it, and return the APK paths' hashes."""
    expected = {}
    for library in verified_libraries:
        source = BUILD_ROOT / 'arm64' / library['name']
        assert sha256_hex(source.read_bytes()) == library['sha256']

        destination = STAGE / ABI / library['name']
        shutil.copyfile(source, destination)
        subprocess.run([str(strip), '--strip-unneeded', str(destination)], check=True)
        expected[f'lib/{ABI}/' + library['name']] = sha256_hex(destination.read_bytes())

    staged_files = {str(path.relative_to(STAGE)) for path in STAGE.rglob('*') if path.is_file()}
    assert staged_files == {name.removeprefix('lib/') for name in expected}
    return expected


def build_experiment_apk() -> Path:
    init_script = BUILD_ROOT / 'experiment.init.gradle'
    init_script.write_text(INIT_SCRIPT)
    subprocess.run(
        [
            './android/gradlew',
            '-p',
            'android',
            '--init-script',
            str(init_script),
            ':app:assembleDebug',
        ],
        env={**os.environ, 'SPEELY_PRIVATE_NATIVE_LIBS': str(STAGE)},
        check=True,
    )
    apk = BUILD_ROOT / 'speely-privacy-experiment.apk'
    shutil.copyfile(BUILT_APK_PATH, apk)
    return apk


def packaged_native_libraries(apk: Path) -> dict:
    with zipfile.ZipFile(apk) as archive:
        return {
            name: sha256_hex(archive.read(name))
            for name in archive.namelist()
            if name.endswith('.so')
        }


def main() -> None:
    REPORT_PATH.parent.mkdir(exist_ok=True)
    REPORT_PATH.write_text(json.dumps({'packaged': False, 'status': 'running'}) + '\n')
    subprocess.run([sys.executable, 'scripts/build/verify-private-native-android.py'], check=True)

    evidence = json.loads((BUILD_ROOT / 'build-evidence.json').read_text())
    verification = json.loads(VERIFICATION_REPORT_PATH.read_text())
    assert verification['verified'] is True

    (STAGE / ABI).mkdir(parents=True, exist_ok=True)
    strip = strip_tool(evidence['ndk'])
    expected = stage_stripped_libraries(verification['libraries'], strip)

    apk = build_experiment_apk()
    actual = packaged_native_libraries(apk)
    assert actual == expected, 'Packaged libraries differ from verified/stripped candidates'

    report = {
        'packaged': True,
        'apk': str(apk),
        'apkSha256': sha256_hex(apk.read_bytes()),
        'libraries': actual,
        'binaryVerificationSha256': sha256_hex(VERIFICATION_REPORT_PATH.read_bytes()),
        'scope': SCOPE,
    }
    REPORT_PATH.write_text(json.dumps(report, indent=2) + '\n')
    print('Experimental APK contains exactly the verified, stripped ARM64 candidate libraries')


if __name__ == '__main__':
    main()

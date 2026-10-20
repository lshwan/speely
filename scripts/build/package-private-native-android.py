"""Package verified ARM64 candidates in an isolated debug APK; never install it."""

from pathlib import Path
import hashlib
import json
import os
import shutil
import subprocess
import sys
import zipfile

report_path = Path('reports/private-native-android-experiment-apk.json')
report_path.parent.mkdir(exist_ok=True)
report_path.write_text(json.dumps({'packaged': False, 'status': 'running'}) + '\n')
root = Path('.cache/private-native-android').resolve()
subprocess.run([sys.executable, 'scripts/build/verify-private-native-android.py'], check=True)
evidence = json.loads((root / 'build-evidence.json').read_text())
verified = json.loads(Path('reports/private-native-android-binary-verification.json').read_text())
assert verified['verified'] is True
stage = root / 'packaged-jni'
(stage / 'arm64-v8a').mkdir(parents=True, exist_ok=True)
strip_tools = list((Path(evidence['ndk']) / 'toolchains/llvm/prebuilt').glob('*/bin/llvm-strip'))
assert len(strip_tools) == 1
expected = {}
for library in verified['libraries']:
    source = root / 'arm64' / library['name']
    assert hashlib.sha256(source.read_bytes()).hexdigest() == library['sha256']
    destination = stage / 'arm64-v8a' / library['name']
    shutil.copyfile(source, destination)
    subprocess.run([str(strip_tools[0]), '--strip-unneeded', str(destination)], check=True)
    expected['lib/arm64-v8a/' + library['name']] = hashlib.sha256(
        destination.read_bytes()
    ).hexdigest()
assert {str(p.relative_to(stage)) for p in stage.rglob('*') if p.is_file()} == {
    name.removeprefix('lib/') for name in expected
}
init_script = root / 'experiment.init.gradle'
init_script.write_text("""// Explicit experiment only; not loaded by normal app builds.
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
""")
subprocess.run(
    ['./android/gradlew', '-p', 'android', '--init-script', str(init_script), ':app:assembleDebug'],
    env={**os.environ, 'SPEELY_PRIVATE_NATIVE_LIBS': str(stage)},
    check=True,
)
apk = root / 'speely-privacy-experiment.apk'
shutil.copyfile('android/app/build/outputs/apk/debug/app-debug.apk', apk)
with zipfile.ZipFile(apk) as archive:
    actual = {
        name: hashlib.sha256(archive.read(name)).hexdigest()
        for name in archive.namelist()
        if name.endswith('.so')
    }
assert actual == expected, 'Packaged libraries differ from verified/stripped candidates'
report = {
    'packaged': True,
    'apk': str(apk),
    'apkSha256': hashlib.sha256(apk.read_bytes()).hexdigest(),
    'libraries': actual,
    'binaryVerificationSha256': hashlib.sha256(
        Path('reports/private-native-android-binary-verification.json').read_bytes()
    ).hexdigest(),
    'scope': 'ARM64-only experimental debug APK, unchanged prebuilt web assets; not installed, runtime/privacy qualified or production build integration',
}
report_path.write_text(json.dumps(report, indent=2) + '\n')
print('Experimental APK contains exactly the verified, stripped ARM64 candidate libraries')

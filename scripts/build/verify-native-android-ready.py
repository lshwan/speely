"""Fail closed if the app would package missing, changed or unreviewed JNI libraries."""

from pathlib import Path
import hashlib
import json

READY_ROOT = Path('.cache/native-android-ready')
REVIEWED_REVISION = '7e356802875add2a88a86c620293ccfe2d2e537d'
EXPECTED_LIBRARIES = {
    'arm64-v8a/libcapllama_jni_v8.so',
    'arm64-v8a/libcapllama_jni_v8_2_dotprod_i8mm.so',
    'x86_64/libcapllama_jni_x86_64.so',
}
# prepare-native-android.py and test-native-android-gate.py read INPUTS, sha and verify.
INPUTS = [
    'scripts/build/build-private-native-android.ts',
    'scripts/build/native-patches/rn-log-before.json',
    'scripts/build/prepare-native-android.py',
    'scripts/build/verify-private-native-android.py',
    'scripts/build/verify-native-android-ready.py',
    'package-lock.json',
]


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def verify():
    manifest = json.loads((READY_ROOT / 'manifest.json').read_text())
    if manifest.get('revision') != REVIEWED_REVISION:
        raise ValueError('Unreviewed native revision')
    if manifest.get('inputSha256') != {path: sha(path) for path in INPUTS}:
        raise ValueError('Native build inputs changed')
    if set(manifest.get('libraries', {})) != EXPECTED_LIBRARIES:
        raise ValueError('Required native ABI coverage is missing')

    jni_root = READY_ROOT / 'jni'
    actual = {
        str(path.relative_to(jni_root)): sha(path) for path in jni_root.rglob('*') if path.is_file()
    }
    if actual != manifest['libraries']:
        raise ValueError('Native libraries are missing, changed or unexpected')
    return manifest


if __name__ == '__main__':
    try:
        verify()
    except Exception as error:
        raise SystemExit(
            'Safe native libraries are not ready. Run python3 scripts/build/prepare-native-android.py. Detail: '
            + str(error)
        )
    print('Verified privacy-patched Android JNI inputs and all three ABI libraries')

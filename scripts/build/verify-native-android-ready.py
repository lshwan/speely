"""Fail closed if the app would package missing, changed or unreviewed JNI libraries."""

from pathlib import Path
import hashlib
import json

ROOT = Path('.cache/native-android-ready')
EXPECTED = {
    'arm64-v8a/libcapllama_jni_v8.so',
    'arm64-v8a/libcapllama_jni_v8_2_dotprod_i8mm.so',
    'x86_64/libcapllama_jni_x86_64.so',
}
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
    manifest = json.loads((ROOT / 'manifest.json').read_text())
    if manifest.get('revision') != '7e356802875add2a88a86c620293ccfe2d2e537d':
        raise ValueError('Unreviewed native revision')
    if manifest.get('inputSha256') != {p: sha(p) for p in INPUTS}:
        raise ValueError('Native build inputs changed')
    if set(manifest.get('libraries', {})) != EXPECTED:
        raise ValueError('Required native ABI coverage is missing')
    actual = {
        str(p.relative_to(ROOT / 'jni')): sha(p) for p in (ROOT / 'jni').rglob('*') if p.is_file()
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

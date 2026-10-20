"""Verify a local USB beta APK against current web assets and private JNI libraries.

No installation, signing, upload or release qualification is performed.
"""

from pathlib import Path
from datetime import datetime, timezone
import hashlib
import json
import subprocess
import sys
import tempfile
import zipfile

if len(sys.argv) != 4:
    raise SystemExit(
        'Usage: python3 scripts/build/verify-android-beta-artifact.py APK API_ORIGIN REPORT'
    )
apk, origin, report_path = Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3])
if origin != 'http://127.0.0.1:4183':
    raise SystemExit('This verifier is only for the local USB beta on port 4183')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


subprocess.run(['python3', 'scripts/build/verify-native-android-ready.py'], check=True)
ready = Path('.cache/native-android-ready')
native = json.loads((ready / 'manifest.json').read_text())
with zipfile.ZipFile(apk) as archive:
    names = archive.namelist()
    require(len(names) == len(set(names)), 'Duplicate ZIP entries')
    config = json.loads(archive.read('assets/capacitor.config.json'))
    require(config['plugins']['NativeModelFiles']['apiOrigin'] == origin, 'Wrong native API origin')
    expected = {
        str(p.relative_to('android/app/src/main/assets/public')): p.read_bytes()
        for p in Path('android/app/src/main/assets/public').rglob('*')
        if p.is_file()
    }
    packaged = {
        name.removeprefix('assets/public/'): archive.read(name)
        for name in names
        if name.startswith('assets/public/') and not name.endswith('/')
    }
    require(packaged == expected, 'Packaged web assets differ from synchronized build')
    require(
        any(origin.encode() in data for name, data in packaged.items() if name.endswith('.js')),
        'Expected frontend API origin is absent',
    )
    with tempfile.TemporaryDirectory(prefix='speely-apk-evidence-') as directory:
        manifest = Path(directory) / 'speely-web-build.json'
        manifest.write_bytes(packaged['speely-web-build.json'])
        subprocess.run(
            ['npx', 'tsx', 'scripts/build/verify-web-build.ts', str(manifest)], check=True
        )
    libraries = {name: sha(archive.read('lib/' + name)) for name in native['libraries']}
    require(libraries == native['libraries'], 'Packaged JNI differs from verified private build')
    packaged_jni = {
        name.removeprefix('lib/')
        for name in names
        if name.startswith('lib/') and 'libcapllama_jni' in name
    }
    require(packaged_jni == set(libraries), 'Unexpected inference JNI library')
    result = {
        'apk': str(apk),
        'apkSha256': sha(apk.read_bytes()),
        'apiOrigin': origin,
        'webFiles': len(packaged),
        'webSourceFiles': len(json.loads(packaged['speely-web-build.json'])['sourceSha256']),
        'libraries': libraries,
        'installationPerformed': False,
        'createdAt': datetime.now(timezone.utc).isoformat(),
        'scope': 'Current web sources/assets, local API origin and private JNI packaging only; no signing, install, runtime or store qualification',
    }
report_path.parent.mkdir(parents=True, exist_ok=True)
report_path.write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(result, indent=2))

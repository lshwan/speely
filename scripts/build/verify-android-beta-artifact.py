"""Verify a local USB beta APK against current web assets and private JNI libraries.

No installation, signing, upload or release qualification is performed.
"""

from dataclasses import dataclass
from pathlib import Path
from datetime import datetime, timezone
import hashlib
import json
import subprocess
import sys
import tempfile
import zipfile

LOCAL_BETA_ORIGIN = 'http://127.0.0.1:4183'
WEB_ASSETS = Path('android/app/src/main/assets/public')
APK_WEB_PREFIX = 'assets/public/'
WEB_BUILD_MANIFEST = 'speely-web-build.json'
NATIVE_MANIFEST_PATH = Path('.cache/native-android-ready/manifest.json')
SCOPE = (
    'Current web sources/assets, local API origin and private JNI packaging only; no signing, '
    'install, runtime or store qualification'
)


@dataclass(frozen=True)
class Arguments:
    apk: Path
    origin: str
    report_path: Path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def parse_arguments() -> Arguments:
    if len(sys.argv) != 4:
        raise SystemExit(
            'Usage: python3 scripts/build/verify-android-beta-artifact.py APK API_ORIGIN REPORT'
        )

    apk, origin, report_path = Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3])
    if origin != LOCAL_BETA_ORIGIN:
        raise SystemExit('This verifier is only for the local USB beta on port 4183')
    return Arguments(apk, origin, report_path)


def check_web_assets(archive: zipfile.ZipFile, names: list, origin: str) -> dict:
    """The packaged web files, after checking them against the synchronized build."""
    config = json.loads(archive.read('assets/capacitor.config.json'))
    require(config['plugins']['NativeModelFiles']['apiOrigin'] == origin, 'Wrong native API origin')

    expected = {
        str(path.relative_to(WEB_ASSETS)): path.read_bytes()
        for path in WEB_ASSETS.rglob('*')
        if path.is_file()
    }
    packaged = {
        name.removeprefix(APK_WEB_PREFIX): archive.read(name)
        for name in names
        if name.startswith(APK_WEB_PREFIX) and not name.endswith('/')
    }
    require(packaged == expected, 'Packaged web assets differ from synchronized build')
    require(
        any(
            origin.encode() in contents
            for name, contents in packaged.items()
            if name.endswith('.js')
        ),
        'Expected frontend API origin is absent',
    )

    with tempfile.TemporaryDirectory(prefix='speely-apk-evidence-') as directory:
        manifest = Path(directory) / WEB_BUILD_MANIFEST
        manifest.write_bytes(packaged[WEB_BUILD_MANIFEST])
        subprocess.run(
            ['npx', 'tsx', 'scripts/build/verify-web-build.ts', str(manifest)], check=True
        )
    return packaged


def check_native_libraries(archive: zipfile.ZipFile, names: list, native: dict) -> dict:
    libraries = {name: sha256_hex(archive.read('lib/' + name)) for name in native['libraries']}
    require(libraries == native['libraries'], 'Packaged JNI differs from verified private build')

    packaged_jni = {
        name.removeprefix('lib/')
        for name in names
        if name.startswith('lib/') and 'libcapllama_jni' in name
    }
    require(packaged_jni == set(libraries), 'Unexpected inference JNI library')
    return libraries


def main() -> None:
    arguments = parse_arguments()
    subprocess.run(['python3', 'scripts/build/verify-native-android-ready.py'], check=True)
    native = json.loads(NATIVE_MANIFEST_PATH.read_text())

    with zipfile.ZipFile(arguments.apk) as archive:
        names = archive.namelist()
        require(len(names) == len(set(names)), 'Duplicate ZIP entries')
        packaged = check_web_assets(archive, names, arguments.origin)
        libraries = check_native_libraries(archive, names, native)

    web_build = json.loads(packaged[WEB_BUILD_MANIFEST])
    verification = {
        'apk': str(arguments.apk),
        'apkSha256': sha256_hex(arguments.apk.read_bytes()),
        'apiOrigin': arguments.origin,
        'webFiles': len(packaged),
        'webSourceFiles': len(web_build['sourceSha256']),
        'libraries': libraries,
        'installationPerformed': False,
        'createdAt': datetime.now(timezone.utc).isoformat(),
        'scope': SCOPE,
    }
    arguments.report_path.parent.mkdir(parents=True, exist_ok=True)
    arguments.report_path.write_text(json.dumps(verification, indent=2) + '\n')
    print(json.dumps(verification, indent=2))


if __name__ == '__main__':
    main()

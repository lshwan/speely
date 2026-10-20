"""Inspect a locally built bundle; this is not Play submission approval."""

from dataclasses import dataclass
from pathlib import Path
import hashlib
import json
import struct
import sys
import zipfile
import xml.etree.ElementTree as ElementTree
from datetime import datetime, timezone

BUNDLE_PATH = Path('android/app/build/outputs/bundle/release/app-release.aab')
MANIFEST_PATH = Path(
    'android/app/build/intermediates/bundle_manifest/release/processApplicationManifestReleaseForBundle/AndroidManifest.xml'
)
REPORT_PATH = 'reports/android-bundle-inspection.json'
ANDROID_NAMESPACE = '{http://schemas.android.com/apk/res/android}'
MINIMUM_TARGET_API = 36
ELF64_LITTLE_ENDIAN_PREFIX = b'\x7fELF\x02\x01'
ELF_HEADER_FORMAT = '<16sHHIQQQIHHHHHH'
PROGRAM_HEADER_FORMAT = '<IIQQQQQQ'
HEADER_PROGRAM_TABLE_OFFSET = 5
HEADER_PROGRAM_ENTRY_SIZE = 9
HEADER_PROGRAM_ENTRY_COUNT = 10
SEGMENT_TYPE = 0
SEGMENT_OFFSET = 2
SEGMENT_VIRTUAL_ADDRESS = 3
SEGMENT_ALIGNMENT = 7
LOADABLE_SEGMENT = 1
PAGE_SIZE_16KB = 16384
SIGNATURE_SUFFIXES = ('.RSA', '.DSA', '.EC')
PROVENANCE = (
    'Actual AAB ZIP/ELF inspection plus companion Gradle bundle manifest XML; not decoded '
    'protobuf manifest, signed-install, Play-generated APK alignment or runtime verification'
)
REMAINING = (
    'HTTPS operational API, signing and installation, API 36/16KB runtime, account '
    'deletion/privacy policies, Play declarations and user review remain separate release '
    'requirements'
)


@dataclass(frozen=True)
class BundleContents:
    config: dict
    libraries: list
    signature_files: list


def android_attribute(name: str) -> str:
    return ANDROID_NAMESPACE + name


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load_segments(library_bytes: bytes, name: str) -> list:
    if library_bytes[:6] != ELF64_LITTLE_ENDIAN_PREFIX:
        raise RuntimeError('Unsupported native ELF format: ' + name)

    header = struct.unpack_from(ELF_HEADER_FORMAT, library_bytes)
    segments = [
        struct.unpack_from(
            PROGRAM_HEADER_FORMAT,
            library_bytes,
            header[HEADER_PROGRAM_TABLE_OFFSET] + i * header[HEADER_PROGRAM_ENTRY_SIZE],
        )
        for i in range(header[HEADER_PROGRAM_ENTRY_COUNT])
    ]
    return [segment for segment in segments if segment[SEGMENT_TYPE] == LOADABLE_SEGMENT]


def is_16kb_aligned(segment: tuple) -> bool:
    page_offset = segment[SEGMENT_VIRTUAL_ADDRESS] - segment[SEGMENT_OFFSET]
    return segment[SEGMENT_ALIGNMENT] >= PAGE_SIZE_16KB and page_offset % PAGE_SIZE_16KB == 0


def native_library_entry(name: str, library_bytes: bytes) -> dict:
    loads = load_segments(library_bytes, name)
    return {
        'path': name,
        'sha256': sha256_hex(library_bytes),
        'loadSegmentAlignment': [segment[SEGMENT_ALIGNMENT] for segment in loads],
        'aligned16KB': bool(loads) and all(is_16kb_aligned(segment) for segment in loads),
    }


def inspect_bundle_archive() -> BundleContents:
    """The bundled Capacitor config, every native library entry and the signature files."""
    with zipfile.ZipFile(BUNDLE_PATH) as archive:
        config = json.loads(archive.read('base/assets/capacitor.config.json'))
        libraries = [
            native_library_entry(name, archive.read(name))
            for name in archive.namelist()
            if name.endswith('.so') and '/lib/' in name
        ]
        signature_files = [
            name
            for name in archive.namelist()
            if name.startswith('META-INF/') and name.endswith(SIGNATURE_SUFFIXES)
        ]
    return BundleContents(config, libraries, signature_files)


def main() -> int:
    manifest_root = ElementTree.fromstring(MANIFEST_PATH.read_bytes())
    uses_sdk = manifest_root.find('uses-sdk')
    application = manifest_root.find('application')
    permissions = sorted(
        node.attrib[android_attribute('name')] for node in manifest_root.findall('uses-permission')
    )
    bundle = inspect_bundle_archive()
    libraries = bundle.libraries

    origin = bundle.config.get('plugins', {}).get('NativeModelFiles', {}).get('apiOrigin', '')
    target_sdk = int(uses_sdk.attrib[android_attribute('targetSdkVersion')])
    checks = {
        'targetApi36OrHigher': target_sdk >= MINIMUM_TARGET_API,
        'releaseNotDebuggable': application.attrib.get(android_attribute('debuggable'), 'false')
        == 'false',
        'backupDisabled': application.attrib.get(android_attribute('allowBackup')) == 'false',
        'cleartextDisabled': application.attrib.get(android_attribute('usesCleartextTraffic'))
        == 'false',
        'noTestNotificationPermission': 'android.permission.POST_NOTIFICATIONS' not in permissions,
        'nativeLibrariesAligned16KB': bool(libraries)
        and all(library['aligned16KB'] for library in libraries),
        'httpsApiConfigured': origin.startswith('https://'),
        'bundleSignaturePresent': bool(bundle.signature_files),
    }

    report = {
        'createdAt': datetime.now(timezone.utc).isoformat(),
        'provenance': PROVENANCE,
        'bundle': str(BUNDLE_PATH),
        'bundleSha256': sha256_hex(BUNDLE_PATH.read_bytes()),
        'manifest': str(MANIFEST_PATH),
        'manifestSha256': sha256_hex(MANIFEST_PATH.read_bytes()),
        'targetSdk': target_sdk,
        'minSdk': int(uses_sdk.attrib[android_attribute('minSdkVersion')]),
        'permissions': permissions,
        'embeddedApiOrigin': origin,
        'libraries': libraries,
        'checks': checks,
        'artifactChecksPassed': all(checks.values()),
        'storeSubmissionReady': False,
        'remaining': REMAINING,
    }
    Path(REPORT_PATH).write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'checks': checks, 'report': REPORT_PATH}, ensure_ascii=False, indent=2))
    return 0 if all(checks.values()) else 1


if __name__ == '__main__':
    sys.exit(main())

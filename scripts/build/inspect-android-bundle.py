"""Inspect a locally built bundle; this is not Play submission approval."""

from pathlib import Path
import hashlib
import json
import struct
import sys
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

bundle = Path('android/app/build/outputs/bundle/release/app-release.aab')
manifest = Path(
    'android/app/build/intermediates/bundle_manifest/release/processApplicationManifestReleaseForBundle/AndroidManifest.xml'
)
android = '{http://schemas.android.com/apk/res/android}'
root = ET.fromstring(manifest.read_bytes())
sdk = root.find('uses-sdk')
app = root.find('application')
permissions = sorted(node.attrib[android + 'name'] for node in root.findall('uses-permission'))
libs = []
with zipfile.ZipFile(bundle) as archive:
    config = json.loads(archive.read('base/assets/capacitor.config.json'))
    for name in archive.namelist():
        if not name.endswith('.so') or '/lib/' not in name:
            continue
        data = archive.read(name)
        if data[:6] != b'\x7fELF\x02\x01':
            raise RuntimeError('Unsupported native ELF format: ' + name)
        header = struct.unpack_from('<16sHHIQQQIHHHHHH', data)
        headers = [
            struct.unpack_from('<IIQQQQQQ', data, header[5] + i * header[9])
            for i in range(header[10])
        ]
        loads = [item for item in headers if item[0] == 1]
        aligned = bool(loads) and all(
            item[7] >= 16384 and (item[3] - item[2]) % 16384 == 0 for item in loads
        )
        libs.append(
            {
                'path': name,
                'sha256': hashlib.sha256(data).hexdigest(),
                'loadSegmentAlignment': [item[7] for item in loads],
                'aligned16KB': aligned,
            }
        )
    signature_files = [
        name
        for name in archive.namelist()
        if name.startswith('META-INF/') and name.endswith(('.RSA', '.DSA', '.EC'))
    ]
origin = config.get('plugins', {}).get('NativeModelFiles', {}).get('apiOrigin', '')
checks = {
    'targetApi36OrHigher': int(sdk.attrib[android + 'targetSdkVersion']) >= 36,
    'releaseNotDebuggable': app.attrib.get(android + 'debuggable', 'false') == 'false',
    'backupDisabled': app.attrib.get(android + 'allowBackup') == 'false',
    'cleartextDisabled': app.attrib.get(android + 'usesCleartextTraffic') == 'false',
    'noTestNotificationPermission': 'android.permission.POST_NOTIFICATIONS' not in permissions,
    'nativeLibrariesAligned16KB': bool(libs) and all(item['aligned16KB'] for item in libs),
    'httpsApiConfigured': origin.startswith('https://'),
    'bundleSignaturePresent': bool(signature_files),
}
report = {
    'createdAt': datetime.now(timezone.utc).isoformat(),
    'provenance': 'Actual AAB ZIP/ELF inspection plus companion Gradle bundle manifest XML; not decoded protobuf manifest, signed-install, Play-generated APK alignment or runtime verification',
    'bundle': str(bundle),
    'bundleSha256': hashlib.sha256(bundle.read_bytes()).hexdigest(),
    'manifest': str(manifest),
    'manifestSha256': hashlib.sha256(manifest.read_bytes()).hexdigest(),
    'targetSdk': int(sdk.attrib[android + 'targetSdkVersion']),
    'minSdk': int(sdk.attrib[android + 'minSdkVersion']),
    'permissions': permissions,
    'embeddedApiOrigin': origin,
    'libraries': libs,
    'checks': checks,
    'artifactChecksPassed': all(checks.values()),
    'storeSubmissionReady': False,
    'remaining': 'HTTPS operational API, signing and installation, API 36/16KB runtime, account deletion/privacy policies, Play declarations and user review remain separate release requirements',
}
Path('reports/android-bundle-inspection.json').write_text(
    json.dumps(report, ensure_ascii=False, indent=2) + '\n'
)
print(
    json.dumps(
        {'checks': checks, 'report': 'reports/android-bundle-inspection.json'},
        ensure_ascii=False,
        indent=2,
    )
)
if not all(checks.values()):
    sys.exit(1)

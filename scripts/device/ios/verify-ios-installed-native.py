"""Identify the private framework embedded in the project simulator app."""

import hashlib
import json
import pathlib
import re
import subprocess

ROOT = pathlib.Path.cwd()
SIMULATOR_NAME = 'Speely_Test_iOS18'
APP_BUNDLE_ID = 'app.speely.diary'
PREPARED_FRAMEWORK = (
    ROOT / '.cache/native-ios-ready/capllama.xcframework/ios-arm64-simulator/capllama.framework'
)
UPSTREAM_FRAMEWORK = (
    ROOT
    / '.cache/native-ios-upstream/capllama.xcframework/ios-arm64_x86_64-simulator/capllama.framework'
)
REPORT_PATH = ROOT / 'reports/native-ios-installed-framework.json'
ARM64_UUID = re.compile(r'UUID: ([\w-]+) \(arm64\)')
SCOPE = (
    'Installed simulator framework UUID and exact Metal bytes; code signing can change full '
    'binary hashes. UI runtime result is recorded separately.'
)


def installed_framework() -> pathlib.Path:
    devices = json.loads(
        subprocess.check_output(['xcrun', 'simctl', 'list', 'devices', 'available', '--json'])
    )
    matches = [
        device
        for runtime_devices in devices['devices'].values()
        for device in runtime_devices
        if device['name'] == SIMULATOR_NAME
    ]
    assert len(matches) == 1, 'Require the project simulator'

    app = pathlib.Path(
        subprocess.check_output(
            ['xcrun', 'simctl', 'get_app_container', matches[0]['udid'], APP_BUNDLE_ID, 'app'],
            text=True,
        ).strip()
    )
    return app / 'Frameworks/capllama.framework'


def binary_uuid(framework: pathlib.Path) -> str:
    output = subprocess.check_output(
        ['xcrun', 'dwarfdump', '--uuid', str(framework / 'capllama')], text=True
    )
    return ARM64_UUID.search(output).group(1)


def file_sha256(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main() -> None:
    subprocess.run(['python3', 'scripts/build/verify-native-ios-ready.py'], check=True)
    installed = installed_framework()

    installed_uuid = binary_uuid(installed)
    prepared_uuid = binary_uuid(PREPARED_FRAMEWORK)
    assert installed_uuid == prepared_uuid and installed_uuid != binary_uuid(UPSTREAM_FRAMEWORK)
    installed_metal = file_sha256(installed / 'default.metallib')
    assert installed_metal == file_sha256(PREPARED_FRAMEWORK / 'default.metallib')

    report = {
        'installedUUID': installed_uuid,
        'preparedUUID': prepared_uuid,
        'baselineUUID': binary_uuid(UPSTREAM_FRAMEWORK),
        'installedBinarySha256': file_sha256(installed / 'capllama'),
        'preparedBinarySha256': file_sha256(PREPARED_FRAMEWORK / 'capllama'),
        'metalSha256': installed_metal,
        'scope': SCOPE,
    }
    REPORT_PATH.write_text(json.dumps(report, indent=2) + '\n')
    print(
        'Installed framework UUID matches private build, differs from upstream; Metal bytes match'
    )


if __name__ == '__main__':
    main()

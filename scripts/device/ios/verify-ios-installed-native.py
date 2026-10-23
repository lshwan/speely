"""Identify the private framework embedded in the suite simulator's installed app."""

import argparse
import hashlib
import json
import pathlib
import re
import subprocess

ROOT = pathlib.Path.cwd()
APP_BUNDLE_ID = 'app.speely.diary'
PREPARED_FRAMEWORK = (
    ROOT / '.cache/native-ios-ready/capllama.xcframework/ios-arm64-simulator/capllama.framework'
)
UPSTREAM_FRAMEWORK = (
    ROOT
    / '.cache/native-ios-upstream/capllama.xcframework/ios-arm64_x86_64-simulator/capllama.framework'
)
ARM64_UUID = re.compile(r'UUID: ([\w-]+) \(arm64\)')
SCOPE = (
    'Installed simulator framework UUID and exact Metal bytes; code signing can change full '
    'binary hashes. UI runtime result is recorded separately.'
)


def installed_framework(simulator_udid: str) -> pathlib.Path:
    app = pathlib.Path(
        subprocess.check_output(
            ['xcrun', 'simctl', 'get_app_container', simulator_udid, APP_BUNDLE_ID, 'app'],
            text=True,
        ).strip()
    )
    assert simulator_udid in str(app), 'The app is not on the suite simulator'
    return app / 'Frameworks/capllama.framework'


def binary_uuid(framework: pathlib.Path) -> str:
    output = subprocess.check_output(
        ['xcrun', 'dwarfdump', '--uuid', str(framework / 'capllama')], text=True
    )
    return ARM64_UUID.search(output).group(1)


def file_sha256(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def parsed_arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description='Run by scripts/device/ios/ios-suite.ts.')
    parser.add_argument('simulator_udid')
    parser.add_argument('output', type=pathlib.Path)
    return parser.parse_args()


def main() -> None:
    arguments = parsed_arguments()
    subprocess.run(['python3', 'scripts/build/verify-native-ios-ready.py'], check=True)
    installed = installed_framework(arguments.simulator_udid)

    installed_uuid = binary_uuid(installed)
    prepared_uuid = binary_uuid(PREPARED_FRAMEWORK)
    # Only a checkout that once installed a package version with an iOS framework has this control.
    baseline_uuid = binary_uuid(UPSTREAM_FRAMEWORK) if UPSTREAM_FRAMEWORK.exists() else None
    assert installed_uuid == prepared_uuid and installed_uuid != baseline_uuid
    installed_metal = file_sha256(installed / 'default.metallib')
    assert installed_metal == file_sha256(PREPARED_FRAMEWORK / 'default.metallib')

    report = {
        'installedUUID': installed_uuid,
        'preparedUUID': prepared_uuid,
        'baselineUUID': baseline_uuid,
        'installedBinarySha256': file_sha256(installed / 'capllama'),
        'preparedBinarySha256': file_sha256(PREPARED_FRAMEWORK / 'capllama'),
        'metalSha256': installed_metal,
        'scope': SCOPE,
    }
    arguments.output.write_text(json.dumps(report, indent=2) + '\n')
    upstream = ', differs from upstream' if baseline_uuid else ' (no upstream framework to compare)'
    print(f'Installed framework UUID matches private build{upstream}; Metal bytes match')


if __name__ == '__main__':
    main()

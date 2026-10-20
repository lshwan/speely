"""Identify the private framework embedded in the project simulator app."""

import hashlib
import json
import pathlib
import re
import subprocess

root = pathlib.Path.cwd()
subprocess.run(['python3', 'scripts/build/verify-native-ios-ready.py'], check=True)
devices = json.loads(
    subprocess.check_output(['xcrun', 'simctl', 'list', 'devices', 'available', '--json'])
)
matches = [
    d for group in devices['devices'].values() for d in group if d['name'] == 'Speely_Test_iOS18'
]
assert len(matches) == 1, 'Require the project simulator'
app = pathlib.Path(
    subprocess.check_output(
        ['xcrun', 'simctl', 'get_app_container', matches[0]['udid'], 'app.speely.diary', 'app'],
        text=True,
    ).strip()
)
installed = app / 'Frameworks/capllama.framework'
prepared = (
    root / '.cache/native-ios-ready/capllama.xcframework/ios-arm64-simulator/capllama.framework'
)
baseline = (
    root
    / '.cache/native-ios-upstream/capllama.xcframework/ios-arm64_x86_64-simulator/capllama.framework'
)


def uuid(path):
    output = subprocess.check_output(
        ['xcrun', 'dwarfdump', '--uuid', str(path / 'capllama')], text=True
    )
    return re.search(r'UUID: ([\w-]+) \(arm64\)', output).group(1)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


assert uuid(installed) == uuid(prepared) and uuid(installed) != uuid(baseline)
assert sha(installed / 'default.metallib') == sha(prepared / 'default.metallib')
report = {
    'installedUUID': uuid(installed),
    'preparedUUID': uuid(prepared),
    'baselineUUID': uuid(baseline),
    'installedBinarySha256': sha(installed / 'capllama'),
    'preparedBinarySha256': sha(prepared / 'capllama'),
    'metalSha256': sha(installed / 'default.metallib'),
    'scope': 'Installed simulator framework UUID and exact Metal bytes; code signing can change full binary hashes. UI runtime result is recorded separately.',
}
(root / 'reports/native-ios-installed-framework.json').write_text(
    json.dumps(report, indent=2) + '\n'
)
print('Installed framework UUID matches private build, differs from upstream; Metal bytes match')

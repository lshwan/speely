"""Fail closed when the installed iOS framework or its build inputs change."""

import hashlib
import json
import pathlib
import sys

# prepare-native-ios.py and test-native-ios-gate.py read require, sha, tree, verify, INPUTS,
# INSTALLED and WRAPPERS; the failure messages quote the condition and those names.
INPUTS = [
    'scripts/build/build-private-native-ios.ts',
    'scripts/build/package-private-native-ios.py',
    'scripts/build/prepare-native-ios.py',
    'scripts/build/verify-native-ios-ready.py',
    'scripts/build/patch-native.mjs',
    'scripts/build/native-patches/rn-log-before.json',
    'scripts/build/native-patches/ios-log-toggle-before.json',
    'package-lock.json',
]
INSTALLED = pathlib.Path(
    'node_modules/@cantoo/capacitor-llama/ios/Sources/CapacitorLlamaPlugin/capllama.xcframework'
)
WRAPPERS = ['LlamaContext.mm', 'CAPLlama.mm', 'CapacitorLlamaPlugin.swift']
REVIEWED_REVISION = '7e356802875add2a88a86c620293ccfe2d2e537d'
FRAMEWORK_BINARY_SUFFIX = '/capllama.framework/capllama'
FRAMEWORK_METAL_LIBRARY_SUFFIX = '/capllama.framework/default.metallib'
EXPECTED_BINARIES = [
    'ios-arm64-simulator/capllama.framework/capllama',
    'ios-arm64/capllama.framework/capllama',
]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def tree(path):
    return {
        str(file_path.relative_to(path)): sha(file_path)
        for file_path in sorted(path.rglob('*'))
        if file_path.is_file()
    }


def verify(root):
    manifest = json.loads((root / '.cache/native-ios-ready/manifest.json').read_text())
    require(
        manifest['revision'] == REVIEWED_REVISION,
        "Native artifact validation failed: manifest['revision'] == '7e356802875add2a88a86c620293ccfe2d2e537d'",
    )
    require(
        manifest['inputs'] == {name: sha(root / name) for name in INPUTS}, 'Build inputs changed'
    )
    require(manifest['files'] == tree(root / INSTALLED), 'Installed framework changed')
    require(
        manifest['wrappers'] == {name: sha(root / INSTALLED.parent / name) for name in WRAPPERS},
        'Wrapper patches changed',
    )

    binaries = [name for name in manifest['files'] if name.endswith(FRAMEWORK_BINARY_SUFFIX)]
    require(
        sorted(binaries) == EXPECTED_BINARIES,
        "Native artifact validation failed: sorted(binaries) == ['ios-arm64-simulator/capllama.framework/capllama', 'ios-arm64/capllama.framework/capllama']",
    )
    for name in binaries:
        require(
            name.replace(FRAMEWORK_BINARY_SUFFIX, FRAMEWORK_METAL_LIBRARY_SUFFIX)
            in manifest['files'],
            "Native artifact validation failed: name.replace('/capllama.framework/capllama', '/capllama.framework/default.metallib') in manifest['files']",
        )
    return manifest


if __name__ == '__main__':
    try:
        verify(pathlib.Path(__file__).resolve().parents[2])
    except Exception as error:
        sys.exit(
            'iOS native privacy verification failed: '
            + str(error)
            + '\nRun python3 scripts/build/prepare-native-ios.py'
        )
    print('Verified privacy-patched iOS ARM64 device/simulator frameworks and wrappers')

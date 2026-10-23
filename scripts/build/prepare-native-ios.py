"""Prepare both iOS ARM64 slices and install only verified private frameworks."""

from dataclasses import dataclass
import importlib.util
import json
import os
import pathlib
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
SLICE_PACKAGES = [('simulator-arm64', 'packaged-simulator'), ('device-arm64', 'packaged-device')]
UPSTREAM_SIMULATOR_BINARY = 'ios-arm64_x86_64-simulator/capllama.framework/capllama'
SCOPE = (
    'ARM64 device and simulator; CPU inference configuration. Physical iPhone and GPU inference '
    'not qualified.'
)


@dataclass(frozen=True)
class PackagedSlice:
    framework: pathlib.Path
    build: dict


def load_guard():
    spec = importlib.util.spec_from_file_location(
        'ios_guard', ROOT / 'scripts/build/verify-native-ios-ready.py'
    )
    guard = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(guard)
    return guard


def is_already_prepared(guard) -> bool:
    try:
        guard.verify(ROOT)
    except Exception:
        # Any verification failure means the frameworks need preparing.
        return False
    return True


# The messages quote the failed condition, matching verify-native-ios-ready.py.
def package_slice(guard, slice_name: str, folder: str) -> PackagedSlice:
    """Build and package one slice; returns its framework path and build evidence."""
    environment = {**os.environ, 'SPEELY_IOS_NATIVE_SLICE': slice_name}
    subprocess.run(
        ['npx', 'tsx', 'scripts/build/build-private-native-ios.ts'], env=environment, check=True
    )
    subprocess.run(
        ['python3', 'scripts/build/package-private-native-ios.py'], env=environment, check=True
    )

    package = ROOT / '.cache/private-native-ios' / folder
    proof = json.loads((package / 'package-evidence.json').read_text())
    guard.require(
        proof['files'] == guard.tree(package / 'capllama.xcframework'),
        "Native artifact validation failed: proof['files'] == guard.tree(package / 'capllama.xcframework')",
    )
    guard.require(
        proof['build']['binarySha256'] == guard.sha(package / 'capllama.framework/capllama'),
        "Native artifact validation failed: proof['build']['binarySha256'] == guard.sha(package / 'capllama.framework/capllama')",
    )
    return PackagedSlice(package / 'capllama.framework', proof['build'])


def back_up_upstream(guard, installed: pathlib.Path) -> None:
    """Preserve the original prebuilt control once, before dependencies are replaced."""
    backup = ROOT / '.cache/native-ios-upstream/capllama.xcframework'
    # capacitor-llama 0.1.6 ships no iOS framework; there is no upstream control to keep.
    if backup.exists() or not installed.exists():
        return

    guard.require(
        (installed / UPSTREAM_SIMULATOR_BINARY).is_file(), 'Original upstream control unavailable'
    )
    backup.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(installed, backup)


def install_candidate(guard, candidate: pathlib.Path, files: dict) -> pathlib.Path:
    """Swap the candidate in for the installed framework via a verified staged copy."""
    installed = ROOT / guard.INSTALLED
    back_up_upstream(guard, installed)

    staged = installed.with_name('capllama-speely-staged.xcframework')
    if staged.exists():
        shutil.rmtree(staged)
    shutil.copytree(candidate, staged)
    guard.require(
        guard.tree(staged) == files,
        'Native artifact validation failed: guard.tree(staged) == files',
    )
    if installed.exists():
        shutil.rmtree(installed)
    staged.rename(installed)
    return installed


def prepare(guard, ready: pathlib.Path) -> None:
    inputs = {name: guard.sha(ROOT / name) for name in guard.INPUTS}
    subprocess.run(['node', 'scripts/build/patch-native.mjs'], check=True)

    framework_arguments = []
    builds = []
    for slice_name, folder in SLICE_PACKAGES:
        packaged = package_slice(guard, slice_name, folder)
        framework_arguments.extend(['-framework', str(packaged.framework)])
        builds.append(packaged.build)

    candidate = ready / 'capllama.xcframework'
    if candidate.exists():
        shutil.rmtree(candidate)
    subprocess.run(
        ['xcodebuild', '-create-xcframework', *framework_arguments, '-output', str(candidate)],
        check=True,
    )
    files = guard.tree(candidate)
    guard.require(
        inputs == {name: guard.sha(ROOT / name) for name in guard.INPUTS},
        'Build inputs changed during preparation',
    )

    installed = install_candidate(guard, candidate, files)
    manifest = {
        'revision': builds[0]['revision'],
        'inputs': inputs,
        'files': files,
        'builds': builds,
        'wrappers': {name: guard.sha(installed.parent / name) for name in guard.WRAPPERS},
        'scope': SCOPE,
    }
    pending_manifest = ready / 'manifest.tmp'
    pending_manifest.write_text(json.dumps(manifest, indent=2) + '\n')
    pending_manifest.replace(ready / 'manifest.json')
    guard.verify(ROOT)
    print('Installed verified iOS privacy frameworks; no device installation performed')


def main() -> None:
    os.chdir(ROOT)
    guard = load_guard()
    if is_already_prepared(guard):
        print('iOS native privacy artifacts are current')
        sys.exit(0)

    guard.require(sys.platform == 'darwin', 'iOS preparation requires macOS and Xcode')
    ready = ROOT / '.cache/native-ios-ready'
    ready.mkdir(parents=True, exist_ok=True)
    lock = ready / 'prepare.lock'
    with lock.open('x') as lock_file:
        lock_file.write(str(os.getpid()))

    try:
        prepare(guard, ready)
    finally:
        lock.unlink()


if __name__ == '__main__':
    main()

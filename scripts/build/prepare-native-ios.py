"""Prepare both iOS ARM64 slices and install only verified private frameworks."""

import importlib.util
import json
import os
import pathlib
import shutil
import subprocess
import sys

root = pathlib.Path(__file__).resolve().parents[2]
os.chdir(root)
spec = importlib.util.spec_from_file_location(
    'ios_guard', root / 'scripts/build/verify-native-ios-ready.py'
)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)
try:
    guard.verify(root)
    print('iOS native privacy artifacts are current')
    sys.exit(0)
except Exception:
    pass
guard.require(sys.platform == 'darwin', 'iOS preparation requires macOS and Xcode')
ready = root / '.cache/native-ios-ready'
ready.mkdir(parents=True, exist_ok=True)
lock = ready / 'prepare.lock'
with lock.open('x') as file:
    file.write(str(os.getpid()))
try:
    inputs = {name: guard.sha(root / name) for name in guard.INPUTS}
    subprocess.run(['node', 'scripts/build/patch-native.mjs'], check=True)
    frameworks = []
    builds = []
    for name, folder in [
        ('simulator-arm64', 'packaged-simulator'),
        ('device-arm64', 'packaged-device'),
    ]:
        env = {**os.environ, 'SPEELY_IOS_NATIVE_SLICE': name}
        subprocess.run(
            ['npx', 'tsx', 'scripts/build/build-private-native-ios.ts'], env=env, check=True
        )
        subprocess.run(
            ['python3', 'scripts/build/package-private-native-ios.py'], env=env, check=True
        )
        package = root / '.cache/private-native-ios' / folder
        proof = json.loads((package / 'package-evidence.json').read_text())
        guard.require(
            proof['files'] == guard.tree(package / 'capllama.xcframework'),
            "Native artifact validation failed: proof['files'] == guard.tree(package / 'capllama.xcframework')",
        )
        guard.require(
            proof['build']['binarySha256'] == guard.sha(package / 'capllama.framework/capllama'),
            "Native artifact validation failed: proof['build']['binarySha256'] == guard.sha(package / 'capllama.framework/capllama')",
        )
        frameworks.extend(['-framework', str(package / 'capllama.framework')])
        builds.append(proof['build'])
    candidate = ready / 'capllama.xcframework'
    if candidate.exists():
        shutil.rmtree(candidate)
    subprocess.run(
        ['xcodebuild', '-create-xcframework', *frameworks, '-output', str(candidate)], check=True
    )
    files = guard.tree(candidate)
    guard.require(
        inputs == {name: guard.sha(root / name) for name in guard.INPUTS},
        'Build inputs changed during preparation',
    )
    installed = root / guard.INSTALLED
    backup = root / '.cache/native-ios-upstream/capllama.xcframework'
    if not backup.exists():
        # Preserve the original prebuilt control before replacing dependencies.
        guard.require(
            (installed / 'ios-arm64_x86_64-simulator/capllama.framework/capllama').is_file(),
            'Original upstream control unavailable',
        )
        backup.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(installed, backup)
    staged = installed.with_name('capllama-speely-staged.xcframework')
    if staged.exists():
        shutil.rmtree(staged)
    shutil.copytree(candidate, staged)
    guard.require(
        guard.tree(staged) == files,
        'Native artifact validation failed: guard.tree(staged) == files',
    )
    shutil.rmtree(installed)
    staged.rename(installed)
    manifest = {
        'revision': builds[0]['revision'],
        'inputs': inputs,
        'files': files,
        'builds': builds,
        'wrappers': {name: guard.sha(installed.parent / name) for name in guard.WRAPPERS},
        'scope': 'ARM64 device and simulator; CPU inference configuration. Physical iPhone and GPU inference not qualified.',
    }
    temporary = ready / 'manifest.tmp'
    temporary.write_text(json.dumps(manifest, indent=2) + '\n')
    temporary.replace(ready / 'manifest.json')
    guard.verify(root)
    print('Installed verified iOS privacy frameworks; no device installation performed')
finally:
    lock.unlink()

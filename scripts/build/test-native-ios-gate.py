"""Run the real iOS guard against isolated valid and tampered installations."""

import importlib.util
import json
import os
import pathlib
import shutil
import subprocess
import tempfile

if not __debug__:
    raise RuntimeError(
        'Run the test harness without Python optimization; it tests optimized guard subprocesses itself'
    )
root = pathlib.Path.cwd()
(root / 'reports/native-ios-gate-tests.json').unlink(missing_ok=True)
spec = importlib.util.spec_from_file_location(
    'ios_guard', root / 'scripts/build/verify-native-ios-ready.py'
)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)
manifest = guard.verify(root)
results = []
with tempfile.TemporaryDirectory(prefix='ios-guard-', dir=root / '.cache') as directory:
    fixture = pathlib.Path(directory)
    paths = guard.INPUTS + ['.cache/native-ios-ready/manifest.json']
    paths += [str(guard.INSTALLED.parent / name) for name in guard.WRAPPERS]
    for name in paths:
        target = fixture / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(root / name, target)
    shutil.copytree(root / guard.INSTALLED, fixture / guard.INSTALLED)
    modes = [[], ['-O']]

    def run(mode):
        return subprocess.run(
            ['python3', *mode, str(fixture / 'scripts/build/verify-native-ios-ready.py')],
            capture_output=True,
            text=True,
        )

    for mode in modes:
        assert run(mode).returncode == 0
        results.append({'case': 'valid', 'optimized': bool(mode), 'passed': True})
    evidence = fixture / '.cache/private-native-ios/simulator-arm64-build.json'
    evidence.parent.mkdir(parents=True, exist_ok=True)
    evidence.write_text(
        json.dumps({'revision': 'unreviewed', 'slice': 'simulator-arm64', 'sdk': 'iphonesimulator'})
    )
    for mode in modes:
        result = subprocess.run(
            ['python3', *mode, str(root / 'scripts/build/package-private-native-ios.py')],
            cwd=fixture,
            env={**os.environ, 'SPEELY_IOS_NATIVE_SLICE': 'simulator-arm64'},
            capture_output=True,
            text=True,
        )
        assert result.returncode != 0 and "evidence['revision']" in result.stderr
        assert not (fixture / '.cache/private-native-ios/packaged-simulator').exists()
        results.append(
            {'case': 'packager-rejects-unreviewed-source', 'optimized': bool(mode), 'passed': True}
        )
    binary = fixture / guard.INSTALLED / 'ios-arm64/capllama.framework/capllama'
    metal = fixture / guard.INSTALLED / 'ios-arm64-simulator/capllama.framework/default.metallib'
    for label, path, remove in [
        ('missing-device-binary', binary, True),
        ('altered-metal', metal, False),
        ('altered-wrapper', fixture / guard.INSTALLED.parent / 'LlamaContext.mm', False),
        (
            'altered-source-input',
            fixture / 'scripts/build/native-patches/ios-log-toggle-before.json',
            False,
        ),
    ]:
        original = path.read_bytes()
        try:
            if remove:
                path.unlink()
            else:
                path.write_bytes(original + b'\nchanged')
            for mode in modes:
                result = run(mode)
                assert (
                    result.returncode != 0
                    and 'iOS native privacy verification failed' in result.stderr
                ), (label, mode)
                results.append({'case': label, 'optimized': bool(mode), 'passed': True})
        finally:
            path.write_bytes(original)
    extra = fixture / guard.INSTALLED / 'unexpected-library'
    extra.write_text('unexpected')
    for mode in modes:
        assert run(mode).returncode != 0
        results.append({'case': 'extra-file', 'optimized': bool(mode), 'passed': True})
    extra.unlink()
    for mode in modes:
        assert run(mode).returncode == 0
(root / 'reports/native-ios-gate-tests.json').write_text(json.dumps(results, indent=2) + '\n')
print('iOS native guard and packager passed 14 normal/optimized checks')

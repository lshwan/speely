"""Run the real iOS guard against isolated valid and tampered installations."""

import importlib.util
import json
import os
import pathlib
import shutil
import subprocess
import tempfile

ROOT = pathlib.Path.cwd()
REPORT_PATH = ROOT / 'reports/native-ios-gate-tests.json'
GUARD_SCRIPT = 'scripts/build/verify-native-ios-ready.py'
PACKAGER_SCRIPT = 'scripts/build/package-private-native-ios.py'
# Each check runs normally and under `python3 -O`, which strips asserts.
PYTHON_MODES = [[], ['-O']]


def load_guard():
    spec = importlib.util.spec_from_file_location('ios_guard', ROOT / GUARD_SCRIPT)
    guard = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(guard)
    return guard


def build_fixture(guard, fixture: pathlib.Path) -> None:
    paths = guard.INPUTS + ['.cache/native-ios-ready/manifest.json']
    paths += [str(guard.INSTALLED.parent / name) for name in guard.WRAPPERS]
    for name in paths:
        target = fixture / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / name, target)

    shutil.copytree(ROOT / guard.INSTALLED, fixture / guard.INSTALLED)


def run_guard(fixture: pathlib.Path, mode: list) -> subprocess.CompletedProcess:
    return subprocess.run(
        ['python3', *mode, str(fixture / GUARD_SCRIPT)],
        capture_output=True,
        text=True,
    )


def check_valid_installation(fixture: pathlib.Path) -> list:
    results = []
    for mode in PYTHON_MODES:
        assert run_guard(fixture, mode).returncode == 0
        results.append({'case': 'valid', 'optimized': bool(mode), 'passed': True})
    return results


def check_packager_rejects_unreviewed_source(fixture: pathlib.Path) -> list:
    evidence = fixture / '.cache/private-native-ios/simulator-arm64-build.json'
    evidence.parent.mkdir(parents=True, exist_ok=True)
    evidence.write_text(
        json.dumps({'revision': 'unreviewed', 'slice': 'simulator-arm64', 'sdk': 'iphonesimulator'})
    )
    results = []
    for mode in PYTHON_MODES:
        packager_run = subprocess.run(
            ['python3', *mode, str(ROOT / PACKAGER_SCRIPT)],
            cwd=fixture,
            env={**os.environ, 'SPEELY_IOS_NATIVE_SLICE': 'simulator-arm64'},
            capture_output=True,
            text=True,
        )
        assert packager_run.returncode != 0 and "evidence['revision']" in packager_run.stderr
        assert not (fixture / '.cache/private-native-ios/packaged-simulator').exists()
        results.append(
            {'case': 'packager-rejects-unreviewed-source', 'optimized': bool(mode), 'passed': True}
        )
    return results


def check_tampered_files(guard, fixture: pathlib.Path) -> list:
    """Each tampering must fail the guard; the file is restored afterwards."""
    installed = fixture / guard.INSTALLED
    tamperings = [
        ('missing-device-binary', installed / 'ios-arm64/capllama.framework/capllama', True),
        (
            'altered-metal',
            installed / 'ios-arm64-simulator/capllama.framework/default.metallib',
            False,
        ),
        ('altered-wrapper', fixture / guard.INSTALLED.parent / 'LlamaContext.mm', False),
        (
            'altered-source-input',
            fixture / 'scripts/build/native-patches/ios-log-toggle-before.json',
            False,
        ),
    ]
    results = []
    for label, path, should_remove in tamperings:
        original = path.read_bytes()
        try:
            if should_remove:
                path.unlink()
            else:
                path.write_bytes(original + b'\nchanged')

            for mode in PYTHON_MODES:
                guard_run = run_guard(fixture, mode)
                assert (
                    guard_run.returncode != 0
                    and 'iOS native privacy verification failed' in guard_run.stderr
                ), (label, mode)
                results.append({'case': label, 'optimized': bool(mode), 'passed': True})
        finally:
            path.write_bytes(original)

    return results


def check_extra_file(guard, fixture: pathlib.Path) -> list:
    extra = fixture / guard.INSTALLED / 'unexpected-library'
    extra.write_text('unexpected')
    results = []
    for mode in PYTHON_MODES:
        assert run_guard(fixture, mode).returncode != 0
        results.append({'case': 'extra-file', 'optimized': bool(mode), 'passed': True})

    extra.unlink()
    for mode in PYTHON_MODES:
        assert run_guard(fixture, mode).returncode == 0
    return results


def main() -> None:
    if not __debug__:
        raise RuntimeError(
            'Run the test harness without Python optimization; it tests optimized guard subprocesses itself'
        )

    REPORT_PATH.unlink(missing_ok=True)
    guard = load_guard()
    guard.verify(ROOT)

    results = []
    with tempfile.TemporaryDirectory(prefix='ios-guard-', dir=ROOT / '.cache') as directory:
        fixture = pathlib.Path(directory)
        build_fixture(guard, fixture)
        results.extend(check_valid_installation(fixture))
        results.extend(check_packager_rejects_unreviewed_source(fixture))
        results.extend(check_tampered_files(guard, fixture))
        results.extend(check_extra_file(guard, fixture))

    REPORT_PATH.write_text(json.dumps(results, indent=2) + '\n')
    print('iOS native guard and packager passed 14 normal/optimized checks')


if __name__ == '__main__':
    main()

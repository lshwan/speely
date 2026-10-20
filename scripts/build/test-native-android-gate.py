"""Exercise the real packaging guard against isolated copies of prepared artifacts."""

from dataclasses import dataclass
from pathlib import Path
import json
import runpy
import shutil
import subprocess
import sys
import tempfile

PROJECT = Path.cwd()
GUARD_SCRIPT = 'scripts/build/verify-native-android-ready.py'
READY_DIRECTORY = '.cache/native-android-ready'
TAMPERED_LIBRARY = 'jni/arm64-v8a/libcapllama_jni_v8.so'
REPORT_PATH = Path('reports/native-android-gate-tests.json')
SCOPE = 'Actual guard CLI against isolated artifact copies; no device or inference claim'


@dataclass(frozen=True)
class Fixture:
    root: Path
    ready: Path
    first_input: str


def remove_library(fixture: Fixture) -> None:
    (fixture.ready / TAMPERED_LIBRARY).unlink()


def modify_library(fixture: Fixture) -> None:
    with (fixture.ready / TAMPERED_LIBRARY).open('ab') as output:
        output.write(b'SYNTHETIC_CORRUPTION')


def add_extra_library(fixture: Fixture) -> None:
    ((fixture.ready / TAMPERED_LIBRARY).parent / 'unexpected.so').write_bytes(b'SYNTHETIC_EXTRA')


def drop_abi_from_manifest(fixture: Fixture) -> None:
    manifest = json.loads((fixture.ready / 'manifest.json').read_text())
    del manifest['libraries']['x86_64/libcapllama_jni_x86_64.so']
    (fixture.ready / 'manifest.json').write_text(json.dumps(manifest))


def change_input(fixture: Fixture) -> None:
    with (fixture.root / fixture.first_input).open('a') as output:
        output.write('\n// SYNTHETIC_INPUT_CHANGE\n')


def leave_valid(fixture: Fixture) -> None:
    pass


TAMPERING_BY_CASE = {
    'valid': leave_valid,
    'missing-library': remove_library,
    'modified-library': modify_library,
    'extra-library': add_extra_library,
    'missing-abi-manifest': drop_abi_from_manifest,
    'changed-input': change_input,
}


def build_fixture(root: Path, inputs: list) -> Fixture:
    for name in inputs:
        destination = root / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(PROJECT / name, destination)

    ready = root / READY_DIRECTORY
    shutil.copytree(PROJECT / READY_DIRECTORY, ready)
    return Fixture(root, ready, inputs[0])


def run_case(case: str, inputs: list) -> dict:
    with tempfile.TemporaryDirectory(prefix='native-gate-', dir='.cache') as temporary:
        fixture = build_fixture(Path(temporary).resolve(), inputs)
        TAMPERING_BY_CASE[case](fixture)

        guard_run = subprocess.run(
            [sys.executable, str(PROJECT / GUARD_SCRIPT)],
            cwd=fixture.root,
            capture_output=True,
            text=True,
        )
        guard_passed = guard_run.returncode == 0
        if guard_passed != (case == 'valid'):
            raise RuntimeError(
                'Unexpected guard result for ' + case + ': ' + guard_run.stdout + guard_run.stderr
            )
        return {'case': case, 'passed': True, 'exitCode': guard_run.returncode}


def main() -> None:
    guard = runpy.run_path(GUARD_SCRIPT)
    guard['verify']()
    results = [run_case(case, guard['INPUTS']) for case in TAMPERING_BY_CASE]

    REPORT_PATH.parent.mkdir(exist_ok=True)
    REPORT_PATH.write_text(json.dumps({'results': results, 'scope': SCOPE}, indent=2) + '\n')
    print('Real native packaging guard: valid control plus five tamper/missing-input cases passed')


if __name__ == '__main__':
    main()

"""Exercise the actual postinstall patcher in an isolated dependency fixture."""

import hashlib
import json
import pathlib
import shutil
import subprocess
import tempfile

ROOT = pathlib.Path.cwd()
PLUGIN = pathlib.Path('node_modules/@cantoo/capacitor-llama')
PLUGIN_SOURCES = PLUGIN / 'ios/Sources/CapacitorLlamaPlugin'
WRAPPER = PLUGIN_SOURCES / 'LlamaContext.mm'
PATCHED_FILES = [
    'scripts/build/patch-native.mjs',
    'scripts/build/native-patches/ios-log-toggle-before.json',
    str(PLUGIN / 'android/src/main/java/com/capllama/CapacitorLlama.java'),
    str(PLUGIN / 'android/src/main/java/com/capllama/LlamaContext.java'),
    str(PLUGIN_SOURCES / 'CapacitorLlamaPlugin.swift'),
    str(WRAPPER),
    str(PLUGIN_SOURCES / 'CAPLlama.mm'),
    'node_modules/@capacitor/ios/Capacitor/Capacitor/Plugins/HttpRequestHandler.swift',
]
UPSTREAM_SOURCES = ROOT / '.cache/capacitor-llama-source/ios/Sources/CapacitorLlamaPlugin'
UPSTREAM_WRAPPERS = ['LlamaContext.mm', 'CAPLlama.mm']
DRIFT_MESSAGE = 'Review required: native privacy patch no longer matches'
REPORT_PATH = ROOT / 'reports/ios-wrapper-patch-tests.json'


def build_fixture(fixture: pathlib.Path) -> None:
    for name in PATCHED_FILES:
        target = fixture / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / name, target)

    for name in UPSTREAM_WRAPPERS:
        shutil.copy2(UPSTREAM_SOURCES / name, fixture / PLUGIN_SOURCES / name)


def run_patcher(fixture: pathlib.Path) -> subprocess.CompletedProcess:
    return subprocess.run(
        ['node', 'scripts/build/patch-native.mjs'], cwd=fixture, capture_output=True, text=True
    )


def fixture_digests(fixture: pathlib.Path) -> list:
    return [hashlib.sha256((fixture / path).read_bytes()).hexdigest() for path in PATCHED_FILES]


def is_rejected_as_drift(patch_run: subprocess.CompletedProcess) -> bool:
    return patch_run.returncode != 0 and DRIFT_MESSAGE in patch_run.stderr


def check_patcher(fixture: pathlib.Path) -> None:
    assert run_patcher(fixture).returncode == 0, 'Clean pinned wrapper did not patch'

    before = fixture_digests(fixture)
    second_run = run_patcher(fixture)
    assert second_run.returncode == 0 and fixture_digests(fixture) == before, (
        'Second patch changed files'
    )

    original = (UPSTREAM_SOURCES / 'LlamaContext.mm').read_text()
    (fixture / WRAPPER).write_text(
        original.replace('  if (enabled) {', '  if (enabled == YES) {', 1)
    )
    assert is_rejected_as_drift(run_patcher(fixture))

    (fixture / WRAPPER).write_text(
        original.replace('NSLog(@"chatTemplate: %@", chatTemplate);', '// changed by upstream')
    )
    assert is_rejected_as_drift(run_patcher(fixture))


def main() -> None:
    with tempfile.TemporaryDirectory(
        prefix='ios-wrapper-patches-', dir=ROOT / '.cache'
    ) as directory:
        fixture = pathlib.Path(directory)
        build_fixture(fixture)
        check_patcher(fixture)

    REPORT_PATH.parent.mkdir(exist_ok=True)
    REPORT_PATH.write_text(
        json.dumps(
            {
                'cleanPatch': True,
                'idempotent': True,
                'toggleDriftRejected': True,
                'missingSinkAnchorRejected': True,
            },
            indent=2,
        )
        + '\n'
    )
    print('Clean application, idempotence and two source-drift rejection checks passed')


if __name__ == '__main__':
    main()

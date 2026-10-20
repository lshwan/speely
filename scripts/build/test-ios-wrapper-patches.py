"""Exercise the actual postinstall patcher in an isolated dependency fixture."""

import hashlib
import json
import pathlib
import shutil
import subprocess
import tempfile

root = pathlib.Path.cwd()
plugin = pathlib.Path('node_modules/@cantoo/capacitor-llama')
wrapper = plugin / 'ios/Sources/CapacitorLlamaPlugin/LlamaContext.mm'
files = [
    'scripts/build/patch-native.mjs',
    'scripts/build/native-patches/ios-log-toggle-before.json',
    str(plugin / 'android/src/main/java/com/capllama/CapacitorLlama.java'),
    str(plugin / 'android/src/main/java/com/capllama/LlamaContext.java'),
    str(plugin / 'ios/Sources/CapacitorLlamaPlugin/CapacitorLlamaPlugin.swift'),
    str(wrapper),
    str(plugin / 'ios/Sources/CapacitorLlamaPlugin/CAPLlama.mm'),
    'node_modules/@capacitor/ios/Capacitor/Capacitor/Plugins/HttpRequestHandler.swift',
]
upstream = root / '.cache/capacitor-llama-source/ios/Sources/CapacitorLlamaPlugin'
with tempfile.TemporaryDirectory(prefix='ios-wrapper-patches-', dir=root / '.cache') as directory:
    fixture = pathlib.Path(directory)
    for name in files:
        target = fixture / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(root / name, target)
    for name in ['LlamaContext.mm', 'CAPLlama.mm']:
        shutil.copy2(upstream / name, fixture / plugin / 'ios/Sources/CapacitorLlamaPlugin' / name)

    def run():
        return subprocess.run(
            ['node', 'scripts/build/patch-native.mjs'], cwd=fixture, capture_output=True, text=True
        )

    assert run().returncode == 0, 'Clean pinned wrapper did not patch'
    digest = lambda: [hashlib.sha256((fixture / path).read_bytes()).hexdigest() for path in files]
    before = digest()
    assert run().returncode == 0 and digest() == before, 'Second patch changed files'
    original = (upstream / 'LlamaContext.mm').read_text()
    (fixture / wrapper).write_text(
        original.replace('  if (enabled) {', '  if (enabled == YES) {', 1)
    )
    drift = run()
    assert (
        drift.returncode != 0
        and 'Review required: native privacy patch no longer matches' in drift.stderr
    )
    (fixture / wrapper).write_text(
        original.replace('NSLog(@"chatTemplate: %@", chatTemplate);', '// changed by upstream')
    )
    missing = run()
    assert (
        missing.returncode != 0
        and 'Review required: native privacy patch no longer matches' in missing.stderr
    )
path = root / 'reports/ios-wrapper-patch-tests.json'
path.parent.mkdir(exist_ok=True)
path.write_text(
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

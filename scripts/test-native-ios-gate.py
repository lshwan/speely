"""Run the real iOS guard against isolated valid and tampered installations."""
import importlib.util
import json
import pathlib
import shutil
import subprocess
import tempfile

root = pathlib.Path.cwd()
spec = importlib.util.spec_from_file_location('ios_guard', root / 'scripts/verify-native-ios-ready.py')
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
    def run():
        return subprocess.run(['python3', str(fixture / 'scripts/verify-native-ios-ready.py')], capture_output=True, text=True)
    assert run().returncode == 0
    results.append({'case': 'valid', 'passed': True})
    binary = fixture / guard.INSTALLED / 'ios-arm64/capllama.framework/capllama'
    metal = fixture / guard.INSTALLED / 'ios-arm64-simulator/capllama.framework/default.metallib'
    for label, path, remove in [
        ('missing-device-binary', binary, True),
        ('altered-metal', metal, False),
        ('altered-wrapper', fixture / guard.INSTALLED.parent / 'LlamaContext.mm', False),
        ('altered-source-input', fixture / 'scripts/native-patches/ios-log-toggle-before.json', False),
    ]:
        original = path.read_bytes()
        try:
            if remove:
                path.unlink()
            else:
                path.write_bytes(original + b'\nchanged')
            result = run()
            assert result.returncode != 0 and 'iOS native privacy verification failed' in result.stderr, label
            results.append({'case': label, 'passed': True})
        finally:
            path.write_bytes(original)
    extra = fixture / guard.INSTALLED / 'unexpected-library'
    extra.write_text('unexpected')
    assert run().returncode != 0
    extra.unlink()
    results.append({'case': 'extra-file', 'passed': True})
    assert run().returncode == 0
(root / 'reports/native-ios-gate-tests.json').write_text(json.dumps(results, indent=2) + '\n')
print('iOS native guard passed one valid control and five rejection cases')

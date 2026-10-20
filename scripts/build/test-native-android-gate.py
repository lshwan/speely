"""Exercise the real packaging guard against isolated copies of prepared artifacts."""

from pathlib import Path
import json
import runpy
import shutil
import subprocess
import sys
import tempfile

project = Path.cwd()
guard = runpy.run_path('scripts/build/verify-native-android-ready.py')
guard['verify']()
results = []
for case in [
    'valid',
    'missing-library',
    'modified-library',
    'extra-library',
    'missing-abi-manifest',
    'changed-input',
]:
    with tempfile.TemporaryDirectory(prefix='native-gate-', dir='.cache') as temporary:
        root = Path(temporary).resolve()
        for name in guard['INPUTS']:
            destination = root / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(project / name, destination)
        ready = root / '.cache/native-android-ready'
        shutil.copytree(project / '.cache/native-android-ready', ready)
        library = ready / 'jni/arm64-v8a/libcapllama_jni_v8.so'
        if case == 'missing-library':
            library.unlink()
        elif case == 'modified-library':
            with library.open('ab') as output:
                output.write(b'SYNTHETIC_CORRUPTION')
        elif case == 'extra-library':
            (library.parent / 'unexpected.so').write_bytes(b'SYNTHETIC_EXTRA')
        elif case == 'missing-abi-manifest':
            manifest = json.loads((ready / 'manifest.json').read_text())
            del manifest['libraries']['x86_64/libcapllama_jni_x86_64.so']
            (ready / 'manifest.json').write_text(json.dumps(manifest))
        elif case == 'changed-input':
            with (root / guard['INPUTS'][0]).open('a') as output:
                output.write('\n// SYNTHETIC_INPUT_CHANGE\n')
        result = subprocess.run(
            [sys.executable, str(project / 'scripts/build/verify-native-android-ready.py')],
            cwd=root,
            capture_output=True,
            text=True,
        )
        expected = result.returncode == 0 if case == 'valid' else result.returncode != 0
        if not expected:
            raise RuntimeError(
                'Unexpected guard result for ' + case + ': ' + result.stdout + result.stderr
            )
        results.append({'case': case, 'passed': True, 'exitCode': result.returncode})
Path('reports').mkdir(exist_ok=True)
Path('reports/native-android-gate-tests.json').write_text(
    json.dumps(
        {
            'results': results,
            'scope': 'Actual guard CLI against isolated artifact copies; no device or inference claim',
        },
        indent=2,
    )
    + '\n'
)
print('Real native packaging guard: valid control plus five tamper/missing-input cases passed')

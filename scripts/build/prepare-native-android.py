"""Prepare all supported Android JNI variants without using upstream prebuilt logging code."""

from pathlib import Path
import json
import os
import runpy
import shutil
import subprocess
import sys

ready = runpy.run_path('scripts/build/verify-native-android-ready.py')
try:
    ready['verify']()
except Exception:
    pass
else:
    print('Verified native libraries already prepared')
    sys.exit(0)
root = Path('.cache/native-android-ready')
root.mkdir(parents=True, exist_ok=True)
lock = root / 'prepare.lock'
try:
    descriptor = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
except FileExistsError:
    raise SystemExit(
        'A native preparation lock exists; verify the recorded process before removing it or restarting'
    )
try:
    with os.fdopen(descriptor, 'w') as output:
        output.write(str(os.getpid()))
    input_hashes = {p: ready['sha'](p) for p in ready['INPUTS']}
    manifest_path = root / 'manifest.json'
    if manifest_path.exists():
        manifest_path.unlink()
    inspect = runpy.run_path('scripts/build/verify-private-native-android.py')['inspect_elf']
    libraries = {}
    builds = {}
    for abi, folder, report_name, machine, targets in [
        (
            'arm64-v8a',
            'arm64',
            'build-evidence.json',
            183,
            ['libcapllama_jni_v8.so', 'libcapllama_jni_v8_2_dotprod_i8mm.so'],
        ),
        ('x86_64', 'x86_64', 'build-evidence-x86_64.json', 62, ['libcapllama_jni_x86_64.so']),
    ]:
        subprocess.run(
            ['npx', 'tsx', 'scripts/build/build-private-native-android.ts'],
            env={**os.environ, 'SPEELY_NATIVE_ABI': abi},
            check=True,
        )
        build_root = Path('.cache/private-native-android')
        evidence = json.loads((build_root / report_name).read_text())
        if (
            evidence['revision'] != '7e356802875add2a88a86c620293ccfe2d2e537d'
            or evidence['abi'] != abi
            or set(evidence['artifacts']) != set(targets)
        ):
            raise ValueError('Unexpected native build evidence')
        for key, path in [('logger', 'cpp/rn-llama.cpp'), ('jni', 'android/src/main/jni.cpp')]:
            if ready['sha'](build_root / 'source' / path) != evidence['patchedSource'][key]:
                raise ValueError('Compiled source differs from build evidence')
        tools = list((Path(evidence['ndk']) / 'toolchains/llvm/prebuilt').glob('*/bin/llvm-strip'))
        if len(tools) != 1:
            raise ValueError('Select an unambiguous native toolchain')
        nm = tools[0].with_name('llvm-nm')

        def bindings(path):
            output = subprocess.check_output(
                [str(nm), '-D', '--defined-only', str(path)], text=True
            )
            return sorted(
                {
                    line.split()[-1]
                    for line in output.splitlines()
                    if line.split() and line.split()[-1].startswith('Java_com_capllama_')
                }
            )

        for name in targets:
            source = build_root / folder / name
            if ready['sha'](source) != evidence['artifacts'][name]:
                raise ValueError('Compiled library hash mismatch')
            baseline = (
                Path('node_modules/@cantoo/capacitor-llama/android/src/main/jniLibs') / abi / name
            )
            exports = bindings(source)
            if not exports or exports != bindings(baseline):
                raise ValueError('JNI export parity failed')
            destination = root / 'jni' / abi / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, destination)
            subprocess.run([str(tools[0]), '--strip-unneeded', str(destination)], check=True)
            inspect(destination.read_bytes(), machine)
            libraries[abi + '/' + name] = ready['sha'](destination)
        builds[abi] = ready['sha'](build_root / report_name)
    if input_hashes != {p: ready['sha'](p) for p in ready['INPUTS']}:
        raise ValueError('Native preparation inputs changed during compilation')
    manifest = {
        'revision': '7e356802875add2a88a86c620293ccfe2d2e537d',
        'libraries': libraries,
        'inputSha256': input_hashes,
        'buildEvidenceSha256': builds,
        'scope': 'Reproducible patched libraries, ELF alignment and JNI exports; runtime coverage is documented separately',
    }
    temporary = root / 'manifest.pending.json'
    temporary.write_text(json.dumps(manifest, indent=2) + '\n')
    temporary.replace(manifest_path)
    ready['verify']()
    print('Prepared and verified both Android ABIs without upstream prebuilt libraries')
finally:
    lock.unlink()

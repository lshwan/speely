"""Check completed experimental binaries; no installation or runtime/privacy claim."""

from pathlib import Path
import hashlib
import json
import struct
import subprocess

ROOT = Path('.cache/private-native-android')
REVISION = '7e356802875add2a88a86c620293ccfe2d2e537d'
NAMES = ('libcapllama_jni_v8.so', 'libcapllama_jni_v8_2_dotprod_i8mm.so')


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def inspect_elf(data, machine=183):
    if len(data) < 64 or data[:7] != b'\x7fELF\x02\x01\x01':
        raise ValueError('Require little-endian ELF64')
    header = struct.unpack_from('<16sHHIQQQIHHHHHH', data)
    if header[1:3] != (3, machine) or header[3] != 1 or header[8] != 64:
        raise ValueError('Require the expected shared-object architecture')
    offset, stride, count = header[5], header[9], header[10]
    if stride != 56 or not count or offset < 64 or offset + stride * count > len(data):
        raise ValueError('Invalid program headers')
    loads = []
    for index in range(count):
        row = struct.unpack_from('<IIQQQQQQ', data, offset + stride * index)
        if row[0] != 1:
            continue
        if row[2] + row[5] > len(data) or row[5] > row[6]:
            raise ValueError('Invalid load segment bounds')
        if row[7] < 16384 or row[7] & (row[7] - 1) or (row[3] - row[2]) % row[7]:
            raise ValueError('Load segment cannot support 16 KiB pages')
        loads.append({'offset': row[2], 'virtualAddress': row[3], 'alignment': row[7]})
    if not loads:
        raise ValueError('Missing load segments')
    return loads


def main():
    evidence_path = ROOT / 'build-evidence.json'
    evidence = json.loads(evidence_path.read_text())
    if evidence['revision'] != REVISION or set(evidence['artifacts']) != set(NAMES):
        raise ValueError('Unexpected build provenance or artifact set')
    for key, file in [('logger', 'cpp/rn-llama.cpp'), ('jni', 'android/src/main/jni.cpp')]:
        if digest(ROOT / 'source' / file) != evidence['patchedSource'][key]:
            raise ValueError('Patched source differs from recorded build')
    nm_candidates = list((Path(evidence['ndk']) / 'toolchains/llvm/prebuilt').glob('*/bin/llvm-nm'))
    if len(nm_candidates) != 1:
        raise ValueError('Select an unambiguous NDK symbol inspector')
    nm = nm_candidates[0]

    def bindings(path):
        output = subprocess.check_output([str(nm), '-D', '--defined-only', str(path)], text=True)
        return sorted(
            {
                line.split()[-1]
                for line in output.splitlines()
                if line.split() and line.split()[-1].startswith('Java_com_capllama_')
            }
        )

    libraries = []
    for name in NAMES:
        candidate = ROOT / 'arm64' / name
        baseline = (
            Path('node_modules/@cantoo/capacitor-llama/android/src/main/jniLibs/arm64-v8a') / name
        )
        actual = digest(candidate)
        if actual != evidence['artifacts'][name]:
            raise ValueError('Library differs from recorded build: ' + name)
        segments = inspect_elf(candidate.read_bytes())
        expected_bindings, actual_bindings = bindings(baseline), bindings(candidate)
        if not expected_bindings or expected_bindings != actual_bindings:
            raise ValueError('JNI export surface changed: ' + name)
        libraries.append(
            {
                'name': name,
                'sha256': actual,
                'baselineSha256': digest(baseline),
                'loadSegments': segments,
                'jniBindings': actual_bindings,
            }
        )
    report = {
        'verified': True,
        'buildEvidenceSha256': digest(evidence_path),
        'revision': REVISION,
        'libraries': libraries,
        'scope': 'ELF alignment, recorded hashes and JNI export parity only; no runtime, log privacy, model accuracy or app installation qualification',
    }
    Path('reports').mkdir(exist_ok=True)
    Path('reports/private-native-android-binary-verification.json').write_text(
        json.dumps(report, indent=2) + '\n'
    )
    print('Verified both ARM64 artifacts, 16 KiB alignment and JNI export parity')


if __name__ == '__main__':
    destination = Path('reports/private-native-android-binary-verification.json')
    destination.parent.mkdir(exist_ok=True)
    destination.write_text(json.dumps({'verified': False, 'status': 'running'}) + '\n')
    try:
        main()
    except Exception as error:
        destination.write_text(
            json.dumps({'verified': False, 'status': 'failed', 'error': str(error)}) + '\n'
        )
        raise

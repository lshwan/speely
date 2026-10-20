"""Check completed experimental binaries; no installation or runtime/privacy claim."""

from pathlib import Path
import hashlib
import json
import struct
import subprocess

BUILD_ROOT = Path('.cache/private-native-android')
REVISION = '7e356802875add2a88a86c620293ccfe2d2e537d'
NAMES = ('libcapllama_jni_v8.so', 'libcapllama_jni_v8_2_dotprod_i8mm.so')
REPORT_PATH = Path('reports/private-native-android-binary-verification.json')
UPSTREAM_ARM64_LIBRARIES = Path(
    'node_modules/@cantoo/capacitor-llama/android/src/main/jniLibs/arm64-v8a'
)
PATCHED_SOURCES = [('logger', 'cpp/rn-llama.cpp'), ('jni', 'android/src/main/jni.cpp')]
JNI_SYMBOL_PREFIX = 'Java_com_capllama_'
ELF64_LITTLE_ENDIAN_PREFIX = b'\x7fELF\x02\x01\x01'
ELF64_HEADER_BYTES = 64
ELF_MACHINE_AARCH64 = 183
ELF_SHARED_OBJECT = 3
ELF_CURRENT_VERSION = 1
ELF_HEADER_FORMAT = '<16sHHIQQQIHHHHHH'
HEADER_TYPE_AND_MACHINE = slice(1, 3)
HEADER_VERSION = 3
HEADER_PROGRAM_TABLE_OFFSET = 5
HEADER_SIZE = 8
HEADER_PROGRAM_ENTRY_SIZE = 9
HEADER_PROGRAM_ENTRY_COUNT = 10
PROGRAM_HEADER_FORMAT = '<IIQQQQQQ'
PROGRAM_HEADER_BYTES = 56
SEGMENT_TYPE = 0
SEGMENT_OFFSET = 2
SEGMENT_VIRTUAL_ADDRESS = 3
SEGMENT_FILE_SIZE = 5
SEGMENT_MEMORY_SIZE = 6
SEGMENT_ALIGNMENT = 7
LOADABLE_SEGMENT = 1
PAGE_SIZE_16KB = 16384
SCOPE = (
    'ELF alignment, recorded hashes and JNI export parity only; no runtime, log privacy, '
    'model accuracy or app installation qualification'
)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_load_segment(segment, library_size):
    if segment[SEGMENT_OFFSET] + segment[SEGMENT_FILE_SIZE] > library_size:
        raise ValueError('Invalid load segment bounds')
    if segment[SEGMENT_FILE_SIZE] > segment[SEGMENT_MEMORY_SIZE]:
        raise ValueError('Invalid load segment bounds')

    alignment = segment[SEGMENT_ALIGNMENT]
    page_offset = segment[SEGMENT_VIRTUAL_ADDRESS] - segment[SEGMENT_OFFSET]
    if alignment < PAGE_SIZE_16KB:
        raise ValueError('Load segment cannot support 16 KiB pages')
    if alignment & (alignment - 1) or page_offset % alignment:
        raise ValueError('Load segment cannot support 16 KiB pages')


# prepare-native-android.py imports this through runpy; keep its name and signature.
def inspect_elf(data, machine=ELF_MACHINE_AARCH64):
    if len(data) < ELF64_HEADER_BYTES or data[:7] != ELF64_LITTLE_ENDIAN_PREFIX:
        raise ValueError('Require little-endian ELF64')

    header = struct.unpack_from(ELF_HEADER_FORMAT, data)
    if (
        header[HEADER_TYPE_AND_MACHINE] != (ELF_SHARED_OBJECT, machine)
        or header[HEADER_VERSION] != ELF_CURRENT_VERSION
        or header[HEADER_SIZE] != ELF64_HEADER_BYTES
    ):
        raise ValueError('Require the expected shared-object architecture')

    table_offset = header[HEADER_PROGRAM_TABLE_OFFSET]
    entry_size = header[HEADER_PROGRAM_ENTRY_SIZE]
    entry_count = header[HEADER_PROGRAM_ENTRY_COUNT]
    if (
        entry_size != PROGRAM_HEADER_BYTES
        or not entry_count
        or table_offset < ELF64_HEADER_BYTES
        or table_offset + entry_size * entry_count > len(data)
    ):
        raise ValueError('Invalid program headers')

    loads = []
    for index in range(entry_count):
        segment = struct.unpack_from(PROGRAM_HEADER_FORMAT, data, table_offset + entry_size * index)
        if segment[SEGMENT_TYPE] != LOADABLE_SEGMENT:
            continue

        check_load_segment(segment, len(data))
        loads.append(
            {
                'offset': segment[SEGMENT_OFFSET],
                'virtualAddress': segment[SEGMENT_VIRTUAL_ADDRESS],
                'alignment': segment[SEGMENT_ALIGNMENT],
            }
        )

    if not loads:
        raise ValueError('Missing load segments')
    return loads


def symbol_inspector(ndk_path):
    candidates = list((Path(ndk_path) / 'toolchains/llvm/prebuilt').glob('*/bin/llvm-nm'))
    if len(candidates) != 1:
        raise ValueError('Select an unambiguous NDK symbol inspector')
    return candidates[0]


def exported_bindings(symbol_tool, library):
    output = subprocess.check_output(
        [str(symbol_tool), '-D', '--defined-only', str(library)], text=True
    )
    return sorted(
        {
            line.split()[-1]
            for line in output.splitlines()
            if line.split() and line.split()[-1].startswith(JNI_SYMBOL_PREFIX)
        }
    )


def checked_evidence(evidence_path):
    evidence = json.loads(evidence_path.read_text())
    if evidence['revision'] != REVISION or set(evidence['artifacts']) != set(NAMES):
        raise ValueError('Unexpected build provenance or artifact set')

    for key, source in PATCHED_SOURCES:
        if digest(BUILD_ROOT / 'source' / source) != evidence['patchedSource'][key]:
            raise ValueError('Patched source differs from recorded build')
    return evidence


def verified_library(name, evidence, symbol_tool):
    candidate = BUILD_ROOT / 'arm64' / name
    baseline = UPSTREAM_ARM64_LIBRARIES / name
    actual = digest(candidate)
    if actual != evidence['artifacts'][name]:
        raise ValueError('Library differs from recorded build: ' + name)

    segments = inspect_elf(candidate.read_bytes())
    expected_bindings = exported_bindings(symbol_tool, baseline)
    actual_bindings = exported_bindings(symbol_tool, candidate)
    if not expected_bindings or expected_bindings != actual_bindings:
        raise ValueError('JNI export surface changed: ' + name)

    return {
        'name': name,
        'sha256': actual,
        'baselineSha256': digest(baseline),
        'loadSegments': segments,
        'jniBindings': actual_bindings,
    }


def main():
    evidence_path = BUILD_ROOT / 'build-evidence.json'
    evidence = checked_evidence(evidence_path)
    symbol_tool = symbol_inspector(evidence['ndk'])
    libraries = [verified_library(name, evidence, symbol_tool) for name in NAMES]

    report = {
        'verified': True,
        'buildEvidenceSha256': digest(evidence_path),
        'revision': REVISION,
        'libraries': libraries,
        'scope': SCOPE,
    }
    REPORT_PATH.parent.mkdir(exist_ok=True)
    REPORT_PATH.write_text(json.dumps(report, indent=2) + '\n')
    print('Verified both ARM64 artifacts, 16 KiB alignment and JNI export parity')


if __name__ == '__main__':
    REPORT_PATH.parent.mkdir(exist_ok=True)
    REPORT_PATH.write_text(json.dumps({'verified': False, 'status': 'running'}) + '\n')
    try:
        main()
    except Exception as error:
        REPORT_PATH.write_text(
            json.dumps({'verified': False, 'status': 'failed', 'error': str(error)}) + '\n'
        )
        raise

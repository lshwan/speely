"""Prepare all supported Android JNI variants without using upstream prebuilt logging code."""

from dataclasses import dataclass
from pathlib import Path
import json
import os
import runpy
import shutil
import subprocess
import sys

READY_ROOT = Path('.cache/native-android-ready')
BUILD_ROOT = Path('.cache/private-native-android')
UPSTREAM_JNI_LIBRARIES = Path('node_modules/@cantoo/capacitor-llama/android/src/main/jniLibs')
REVIEWED_REVISION = '7e356802875add2a88a86c620293ccfe2d2e537d'
JNI_SYMBOL_PREFIX = 'Java_com_capllama_'
PATCHED_SOURCES = [('logger', 'cpp/rn-llama.cpp'), ('jni', 'android/src/main/jni.cpp')]
LOCK_FILE_MODE = 0o600
SCOPE = (
    'Reproducible patched libraries, ELF alignment and JNI exports; runtime coverage is '
    'documented separately'
)


@dataclass(frozen=True)
class AbiBuild:
    abi: str
    folder: str
    evidence_name: str
    elf_machine: int
    libraries: list


@dataclass(frozen=True)
class PreparedAbi:
    library_hashes: dict
    evidence_sha256: str


ELF_MACHINE_AARCH64 = 183
ELF_MACHINE_X86_64 = 62
ABI_BUILDS = [
    AbiBuild(
        'arm64-v8a',
        'arm64',
        'build-evidence.json',
        ELF_MACHINE_AARCH64,
        ['libcapllama_jni_v8.so', 'libcapllama_jni_v8_2_dotprod_i8mm.so'],
    ),
    AbiBuild(
        'x86_64',
        'x86_64',
        'build-evidence-x86_64.json',
        ELF_MACHINE_X86_64,
        ['libcapllama_jni_x86_64.so'],
    ),
]


def is_already_prepared(ready: dict) -> bool:
    try:
        ready['verify']()
    except Exception:
        # Any verification failure means the libraries need preparing.
        return False
    return True


def exported_bindings(nm: Path, library: Path) -> list:
    output = subprocess.check_output([str(nm), '-D', '--defined-only', str(library)], text=True)
    return sorted(
        {
            line.split()[-1]
            for line in output.splitlines()
            if line.split() and line.split()[-1].startswith(JNI_SYMBOL_PREFIX)
        }
    )


def checked_build_evidence(ready: dict, build: AbiBuild) -> dict:
    subprocess.run(
        ['npx', 'tsx', 'scripts/build/build-private-native-android.ts'],
        env={**os.environ, 'SPEELY_NATIVE_ABI': build.abi},
        check=True,
    )
    evidence = json.loads((BUILD_ROOT / build.evidence_name).read_text())
    if (
        evidence['revision'] != REVIEWED_REVISION
        or evidence['abi'] != build.abi
        or set(evidence['artifacts']) != set(build.libraries)
    ):
        raise ValueError('Unexpected native build evidence')

    for key, path in PATCHED_SOURCES:
        if ready['sha'](BUILD_ROOT / 'source' / path) != evidence['patchedSource'][key]:
            raise ValueError('Compiled source differs from build evidence')
    return evidence


def ndk_strip_tool(ndk_path: str) -> Path:
    tools = list((Path(ndk_path) / 'toolchains/llvm/prebuilt').glob('*/bin/llvm-strip'))
    if len(tools) != 1:
        raise ValueError('Select an unambiguous native toolchain')
    return tools[0]


def prepare_abi(ready: dict, inspect_elf, build: AbiBuild) -> PreparedAbi:
    """Build, check and strip one ABI's libraries into the ready tree."""
    evidence = checked_build_evidence(ready, build)
    strip = ndk_strip_tool(evidence['ndk'])
    nm = strip.with_name('llvm-nm')

    library_hashes = {}
    for name in build.libraries:
        source = BUILD_ROOT / build.folder / name
        if ready['sha'](source) != evidence['artifacts'][name]:
            raise ValueError('Compiled library hash mismatch')

        exports = exported_bindings(nm, source)
        if not exports or exports != exported_bindings(
            nm, UPSTREAM_JNI_LIBRARIES / build.abi / name
        ):
            raise ValueError('JNI export parity failed')

        destination = READY_ROOT / 'jni' / build.abi / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, destination)
        subprocess.run([str(strip), '--strip-unneeded', str(destination)], check=True)
        inspect_elf(destination.read_bytes(), build.elf_machine)
        library_hashes[build.abi + '/' + name] = ready['sha'](destination)

    return PreparedAbi(library_hashes, ready['sha'](BUILD_ROOT / build.evidence_name))


def input_hashes(ready: dict) -> dict:
    return {path: ready['sha'](path) for path in ready['INPUTS']}


def prepare(ready: dict) -> None:
    hashes_before = input_hashes(ready)
    manifest_path = READY_ROOT / 'manifest.json'
    if manifest_path.exists():
        manifest_path.unlink()

    inspect_elf = runpy.run_path('scripts/build/verify-private-native-android.py')['inspect_elf']
    libraries = {}
    builds = {}
    for build in ABI_BUILDS:
        prepared = prepare_abi(ready, inspect_elf, build)
        libraries.update(prepared.library_hashes)
        builds[build.abi] = prepared.evidence_sha256

    if hashes_before != input_hashes(ready):
        raise ValueError('Native preparation inputs changed during compilation')

    manifest = {
        'revision': REVIEWED_REVISION,
        'libraries': libraries,
        'inputSha256': hashes_before,
        'buildEvidenceSha256': builds,
        'scope': SCOPE,
    }
    pending_manifest = READY_ROOT / 'manifest.pending.json'
    pending_manifest.write_text(json.dumps(manifest, indent=2) + '\n')
    pending_manifest.replace(manifest_path)
    ready['verify']()
    print('Prepared and verified both Android ABIs without upstream prebuilt libraries')


def main() -> None:
    ready = runpy.run_path('scripts/build/verify-native-android-ready.py')
    if is_already_prepared(ready):
        print('Verified native libraries already prepared')
        sys.exit(0)

    READY_ROOT.mkdir(parents=True, exist_ok=True)
    lock = READY_ROOT / 'prepare.lock'
    try:
        descriptor = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL, LOCK_FILE_MODE)
    except FileExistsError:
        raise SystemExit(
            'A native preparation lock exists; verify the recorded process before removing it or restarting'
        )

    try:
        with os.fdopen(descriptor, 'w') as lock_file:
            lock_file.write(str(os.getpid()))
        prepare(ready)
    finally:
        lock.unlink()


if __name__ == '__main__':
    main()

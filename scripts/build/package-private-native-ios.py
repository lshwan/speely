"""Package one isolated iOS slice. Never replaces app dependencies."""

from dataclasses import dataclass
import hashlib
import json
import pathlib
import shutil
import subprocess
import os

BUILD_ROOT = pathlib.Path('.cache/private-native-ios').resolve()
SLICES = ['simulator-arm64', 'device-arm64']
REVIEWED_REVISION = '7e356802875add2a88a86c620293ccfe2d2e537d'
MINIMUM_IOS_VERSION = '14.0'
COPIED_HEADERS = [('*.h', ''), ('common/jinja/*.h', 'jinja'), ('nlohmann/*.hpp', 'nlohmann')]
COMMON_HEADERS = ['chat.h', 'common.h', 'sampling.h', 'json-schema-to-grammar.h', 'peg-parser.h']


@dataclass(frozen=True)
class VerifiedSlice:
    evidence: dict
    binary: pathlib.Path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def file_sha256(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def is_simulator(sdk: str) -> bool:
    return sdk == 'iphonesimulator'


# The messages quote the failed condition; scripts/build/test-native-ios-gate.py matches on them.
def verified_binary(slice_name: str, sdk: str) -> VerifiedSlice:
    """The slice's build evidence and compiled binary, after checking both against each other."""
    require(
        slice_name in SLICES,
        "Native artifact validation failed: slice_name in ['simulator-arm64', 'device-arm64']",
    )
    evidence = json.loads((BUILD_ROOT / (slice_name + '-build.json')).read_text())
    require(
        evidence['revision'] == REVIEWED_REVISION,
        "Native artifact validation failed: evidence['revision'] == '7e356802875add2a88a86c620293ccfe2d2e537d'",
    )
    require(
        evidence['slice'] == slice_name and evidence['sdk'] == sdk,
        "Native artifact validation failed: evidence['slice'] == slice_name and evidence['sdk'] == sdk",
    )

    binary = BUILD_ROOT / slice_name / ('Release-' + sdk) / 'capllama.framework/capllama'
    require(file_sha256(binary) == evidence['binarySha256'], 'Compiled binary changed')
    require(
        file_sha256(BUILD_ROOT / 'source/cpp/rn-llama.cpp') == evidence['patchedSourceSha256'],
        'Patched source changed',
    )
    require(
        subprocess.check_output(['xcrun', 'lipo', '-archs', str(binary)], text=True).strip()
        == 'arm64',
        "Native artifact validation failed: subprocess.check_output(['xcrun', 'lipo', '-archs', str(binary)], text=True).strip() == 'arm64'",
    )
    build_info = subprocess.check_output(['xcrun', 'vtool', '-show-build', str(binary)], text=True)
    expected_platform = 'platform IOSSIMULATOR' if is_simulator(sdk) else 'platform IOS\n'
    require(expected_platform in build_info, 'Wrong framework platform')
    return VerifiedSlice(evidence, binary)


def replace_directory(source: pathlib.Path, target: pathlib.Path) -> None:
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(source, target)


def copy_headers(framework: pathlib.Path, source: pathlib.Path) -> None:
    headers = framework / 'Headers'
    headers.mkdir(exist_ok=True)
    for pattern, folder in COPIED_HEADERS:
        target = headers / folder
        target.mkdir(exist_ok=True)
        for path in source.glob(pattern):
            shutil.copy2(path, target / path.name)

    for name in COMMON_HEADERS:
        shutil.copy2(source / 'common' / name, headers / name)


def compile_metal_library(sdk: str, metal_source: pathlib.Path, destination: pathlib.Path) -> None:
    # This pinned backend looks for default.metallib, not upstream's old ggml-llama-sim.metallib
    # name. Compile matching kernels instead of renaming an opaque prebuilt library which may
    # belong to a different source revision.
    metal_object = destination / 'kernels.air'
    minimum_version_flag = (
        f'-mios-simulator-version-min={MINIMUM_IOS_VERSION}'
        if is_simulator(sdk)
        else f'-mios-version-min={MINIMUM_IOS_VERSION}'
    )
    subprocess.run(
        [
            'xcrun',
            '--sdk',
            sdk,
            'metal',
            '-c',
            '-std=ios-metal2.3',
            minimum_version_flag,
            str(metal_source),
            '-o',
            str(metal_object),
        ],
        check=True,
    )
    subprocess.run(
        [
            'xcrun',
            '--sdk',
            sdk,
            'metallib',
            str(metal_object),
            '-o',
            str(destination / 'capllama.framework' / 'default.metallib'),
        ],
        check=True,
    )


def create_xcframework(framework: pathlib.Path, xcframework: pathlib.Path) -> None:
    if xcframework.exists():
        shutil.rmtree(xcframework)
    subprocess.run(
        [
            'xcodebuild',
            '-create-xcframework',
            '-framework',
            str(framework),
            '-output',
            str(xcframework),
        ],
        check=True,
    )


def main() -> None:
    slice_name = os.environ.get('SPEELY_IOS_NATIVE_SLICE', 'simulator-arm64')
    sdk = 'iphonesimulator' if slice_name == 'simulator-arm64' else 'iphoneos'
    verified = verified_binary(slice_name, sdk)

    destination = BUILD_ROOT / ('packaged-simulator' if is_simulator(sdk) else 'packaged-device')
    destination.mkdir(exist_ok=True)
    (destination / 'package-evidence.json').unlink(missing_ok=True)
    framework = destination / 'capllama.framework'
    replace_directory(verified.binary.parent, framework)

    source = BUILD_ROOT / 'source/cpp'
    copy_headers(framework, source)
    metal_source = source / 'ggml-metal/ggml-metal.metal'
    compile_metal_library(sdk, metal_source, destination)

    xcframework = destination / 'capllama.xcframework'
    create_xcframework(framework, xcframework)

    files = {
        str(path.relative_to(xcframework)): file_sha256(path)
        for path in sorted(xcframework.rglob('*'))
        if path.is_file()
    }
    metal_compiler = subprocess.check_output(
        ['xcrun', '--sdk', sdk, 'metal', '--version'], text=True
    ).strip()
    package_evidence = {
        'build': verified.evidence,
        'files': files,
        'metalSourceSha256': file_sha256(metal_source),
        'metalCompiler': metal_compiler,
        'scope': slice_name + ' packaging only; no app integration or runtime qualification',
    }
    (destination / 'package-evidence.json').write_text(
        json.dumps(package_evidence, indent=2) + '\n'
    )
    print('Packaged isolated ' + slice_name + ' XCFramework; app dependency unchanged')


if __name__ == '__main__':
    main()

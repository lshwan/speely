"""Package one isolated iOS slice. Never replaces app dependencies."""

import hashlib
import json
import pathlib
import shutil
import subprocess
import os


def require(condition, message):
    if not condition:
        raise ValueError(message)


root = pathlib.Path('.cache/private-native-ios').resolve()
slice_name = os.environ.get('SPEELY_IOS_NATIVE_SLICE', 'simulator-arm64')
require(
    slice_name in ['simulator-arm64', 'device-arm64'],
    "Native artifact validation failed: slice_name in ['simulator-arm64', 'device-arm64']",
)
sdk = 'iphonesimulator' if slice_name == 'simulator-arm64' else 'iphoneos'
evidence = json.loads((root / (slice_name + '-build.json')).read_text())
require(
    evidence['revision'] == '7e356802875add2a88a86c620293ccfe2d2e537d',
    "Native artifact validation failed: evidence['revision'] == '7e356802875add2a88a86c620293ccfe2d2e537d'",
)
require(
    evidence['slice'] == slice_name and evidence['sdk'] == sdk,
    "Native artifact validation failed: evidence['slice'] == slice_name and evidence['sdk'] == sdk",
)
sha = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
binary = root / slice_name / ('Release-' + sdk) / 'capllama.framework/capllama'
require(sha(binary) == evidence['binarySha256'], 'Compiled binary changed')
require(
    sha(root / 'source/cpp/rn-llama.cpp') == evidence['patchedSourceSha256'],
    'Patched source changed',
)
require(
    subprocess.check_output(['xcrun', 'lipo', '-archs', str(binary)], text=True).strip() == 'arm64',
    "Native artifact validation failed: subprocess.check_output(['xcrun', 'lipo', '-archs', str(binary)], text=True).strip() == 'arm64'",
)
platform = subprocess.check_output(['xcrun', 'vtool', '-show-build', str(binary)], text=True)
require(
    ('platform IOSSIMULATOR' if sdk == 'iphonesimulator' else 'platform IOS\n') in platform,
    'Wrong framework platform',
)
destination = root / ('packaged-simulator' if sdk == 'iphonesimulator' else 'packaged-device')
destination.mkdir(exist_ok=True)
(destination / 'package-evidence.json').unlink(missing_ok=True)
framework = destination / 'capllama.framework'
if framework.exists():
    shutil.rmtree(framework)
shutil.copytree(binary.parent, framework)
headers = framework / 'Headers'
headers.mkdir(exist_ok=True)
source = root / 'source/cpp'
for pattern, folder in [('*.h', ''), ('common/jinja/*.h', 'jinja'), ('nlohmann/*.hpp', 'nlohmann')]:
    target = headers / folder
    target.mkdir(exist_ok=True)
    for path in source.glob(pattern):
        shutil.copy2(path, target / path.name)
for name in ['chat.h', 'common.h', 'sampling.h', 'json-schema-to-grammar.h', 'peg-parser.h']:
    shutil.copy2(source / 'common' / name, headers / name)
# This pinned backend looks for default.metallib, not upstream's old
# ggml-llama-sim.metallib name. Compile matching kernels instead of renaming
# an opaque prebuilt library which may belong to a different source revision.
metal_source = source / 'ggml-metal/ggml-metal.metal'
metal_object = destination / 'kernels.air'
minimum = (
    '-mios-simulator-version-min=14.0' if sdk == 'iphonesimulator' else '-mios-version-min=14.0'
)
subprocess.run(
    [
        'xcrun',
        '--sdk',
        sdk,
        'metal',
        '-c',
        '-std=ios-metal2.3',
        minimum,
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
        str(framework / 'default.metallib'),
    ],
    check=True,
)
xcframework = destination / 'capllama.xcframework'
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
files = {
    str(path.relative_to(xcframework)): sha(path)
    for path in sorted(xcframework.rglob('*'))
    if path.is_file()
}
(destination / 'package-evidence.json').write_text(
    json.dumps(
        {
            'build': evidence,
            'files': files,
            'metalSourceSha256': sha(metal_source),
            'metalCompiler': subprocess.check_output(
                ['xcrun', '--sdk', sdk, 'metal', '--version'], text=True
            ).strip(),
            'scope': slice_name + ' packaging only; no app integration or runtime qualification',
        },
        indent=2,
    )
    + '\n'
)
print('Packaged isolated ' + slice_name + ' XCFramework; app dependency unchanged')

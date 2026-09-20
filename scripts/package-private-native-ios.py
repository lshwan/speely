"""Package an isolated, simulator-only candidate. Never replaces app dependencies."""
import hashlib
import json
import pathlib
import shutil
import subprocess

root = pathlib.Path('.cache/private-native-ios').resolve()
evidence = json.loads((root / 'simulator-arm64-build.json').read_text())
assert evidence['revision'] == '7e356802875add2a88a86c620293ccfe2d2e537d'
assert evidence['slice'] == 'simulator-arm64'
sha = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
binary = root / 'simulator-arm64/Release-iphonesimulator/capllama.framework/capllama'
assert sha(binary) == evidence['binarySha256'], 'Compiled binary changed'
assert sha(root / 'source/cpp/rn-llama.cpp') == evidence['patchedSourceSha256'], 'Patched source changed'
assert subprocess.check_output(['xcrun', 'lipo', '-archs', str(binary)], text=True).strip() == 'arm64'
platform = subprocess.check_output(['xcrun', 'vtool', '-show-build', str(binary)], text=True)
assert 'IOSSIMULATOR' in platform, 'Not a simulator framework'
destination = root / 'packaged-simulator'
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
metal_object = destination / 'simulator-kernels.air'
subprocess.run(['xcrun', '--sdk', 'iphonesimulator', 'metal', '-c',
                '-std=ios-metal2.3', '-mios-simulator-version-min=14.0',
                str(metal_source), '-o', str(metal_object)], check=True)
subprocess.run(['xcrun', '--sdk', 'iphonesimulator', 'metallib', str(metal_object),
                '-o', str(framework / 'default.metallib')], check=True)
xcframework = destination / 'capllama.xcframework'
if xcframework.exists():
    shutil.rmtree(xcframework)
subprocess.run(['xcodebuild', '-create-xcframework', '-framework', str(framework), '-output', str(xcframework)], check=True)
files = {str(path.relative_to(xcframework)): sha(path) for path in sorted(xcframework.rglob('*')) if path.is_file()}
(destination / 'package-evidence.json').write_text(json.dumps({
    'build': evidence, 'files': files, 'metalSourceSha256': sha(metal_source),
    'metalCompiler': subprocess.check_output(['xcrun', '--sdk', 'iphonesimulator', 'metal', '--version'], text=True).strip(),
    'scope': 'Simulator ARM64 only; no app integration or runtime qualification',
}, indent=2) + '\n')
print('Packaged isolated simulator ARM64 XCFramework; app dependency unchanged')

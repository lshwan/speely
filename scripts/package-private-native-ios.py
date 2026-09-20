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
shutil.copy2(source / 'ggml-llama-sim.metallib', framework / 'ggml-llama-sim.metallib')
xcframework = destination / 'capllama.xcframework'
if xcframework.exists():
    shutil.rmtree(xcframework)
subprocess.run(['xcodebuild', '-create-xcframework', '-framework', str(framework), '-output', str(xcframework)], check=True)
files = {str(path.relative_to(xcframework)): sha(path) for path in sorted(xcframework.rglob('*')) if path.is_file()}
(destination / 'package-evidence.json').write_text(json.dumps({
    'build': evidence, 'files': files,
    'scope': 'Simulator ARM64 only; no app integration or runtime qualification',
}, indent=2) + '\n')
print('Packaged isolated simulator ARM64 XCFramework; app dependency unchanged')

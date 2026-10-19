"""Compare actual iOS framework logging with synthetic input, outside the app UI."""
import hashlib
import json
import pathlib
import subprocess
import sys

variant = sys.argv[1] if len(sys.argv) == 2 else ''
assert variant in ['baseline', 'candidate'], 'Choose baseline or candidate'
root = pathlib.Path.cwd()
out = root / '.cache/private-native-ios' / ('probe-' + variant)
out.mkdir(parents=True, exist_ok=True)
report = root / 'reports' / ('ios-native-log-' + variant + '.json')
report.unlink(missing_ok=True)
plugin = root / 'node_modules/@cantoo/capacitor-llama/ios/Sources/CapacitorLlamaPlugin'
wrapper = (root / '.cache/capacitor-llama-source/ios/Sources/CapacitorLlamaPlugin/LlamaContext.mm'
           if variant == 'baseline' else plugin / 'LlamaContext.mm')
framework = (plugin / 'capllama.xcframework/ios-arm64_x86_64-simulator/capllama.framework'
             if variant == 'baseline' else root / '.cache/private-native-ios/packaged-simulator/capllama.framework')
backup = root / '.cache/native-ios-upstream/capllama.xcframework/ios-arm64_x86_64-simulator/capllama.framework'
if variant == 'baseline' and backup.exists():
    framework = backup
model = root / '.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf'
sha = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
assert sha(model) == '9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031'
fixture = root / '.cache/native-batch-fixture.json'
assert json.loads(fixture.read_text())['scope'].startswith('Synthetic')
devices = json.loads(subprocess.check_output(['xcrun', 'simctl', 'list', 'devices', 'available', '--json']))
matches = [d for group in devices['devices'].values() for d in group if d['name'] == 'Speely_Test_iOS18']
assert len(matches) == 1, 'Require exactly one project-owned simulator'
device = matches[0]
sdk = subprocess.check_output(['xcrun', '--sdk', 'iphonesimulator', '--show-sdk-path'], text=True).strip()
probe = root / 'scripts/build/native-patches/ios-log-probe.mm'
executable = out / 'probe'
command = ['xcrun', '--sdk', 'iphonesimulator', 'clang++', '-std=c++20', '-fno-objc-arc', '-fblocks',
           '-target', 'arm64-apple-ios14.0-simulator', '-isysroot', sdk,
           '-include', 'Foundation/Foundation.h', '-I', str(plugin), '-I', str(framework / 'Headers'),
           '-F', str(framework.parent), '-framework', 'capllama', '-framework', 'Foundation', '-framework', 'Metal',
           '-Wl,-rpath,' + str(framework.parent), str(probe), str(wrapper), '-o', str(executable)]
with (out / 'compile.log').open('w') as log:
    subprocess.run(command, stdout=log, stderr=subprocess.STDOUT, check=True)
started = device['state'] != 'Booted'
try:
    if started:
        subprocess.run(['xcrun', 'simctl', 'boot', device['udid']], check=True)
    subprocess.run(['xcrun', 'simctl', 'bootstatus', device['udid'], '-b'], check=True, timeout=120)
    output = out / 'completion.json'
    output.unlink(missing_ok=True)
    with (out / 'runtime.log').open('w') as log:
        run = subprocess.run(['xcrun', 'simctl', 'spawn', device['udid'], str(executable), str(model), str(fixture), str(output)],
                             stdout=log, stderr=subprocess.STDOUT, timeout=180)
    logs = (out / 'runtime.log').read_text()
    assert run.returncode == 0, 'Runtime failed; inspect ignored runtime.log'
    assert logs.count('SPEELY_IOS_PRIVACY_BEGIN') == 1 and logs.count('SPEELY_IOS_PRIVACY_END') == 1, 'Missing runtime boundaries'
    completion = json.loads(output.read_text())
    category = json.loads(completion['text'])['category']
    assert category == '카페', 'Synthetic inference did not produce expected category'
    leaked = [marker for marker in ['SPEELY_PRIVATE_', 'prompt_tokens =', 'loadPrompt:'] if marker in logs]
    report.parent.mkdir(exist_ok=True)
    report.write_text(json.dumps({
        'variant': variant, 'device': device['name'], 'exitCode': run.returncode,
        'category': category, 'leakMarkers': leaked, 'privacyPassed': not leaked,
        'sha256': {name: sha(path) for name, path in {
            'probeSource': probe, 'wrapper': wrapper, 'framework': framework / 'capllama',
            'executable': executable, 'fixture': fixture, 'model': model, 'runtimeLog': out / 'runtime.log',
        }.items()},
        'scope': 'Real simulator CPU inference, both native log toggles/callback and missing modelInfo path; synthetic only. Not app UI, physical iPhone, GPU inference, all error/crash or all output logging qualification.',
    }, indent=2, ensure_ascii=False) + '\n')
    print(json.dumps({'variant': variant, 'category': category, 'leakMarkers': leaked, 'privacyPassed': not leaked}, ensure_ascii=False))
    if leaked:
        sys.exit(1)
finally:
    if started:
        subprocess.run(['xcrun', 'simctl', 'shutdown', device['udid']], check=True)

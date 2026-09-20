"""Independently check baseline/candidate runtime witnesses and their artifacts."""
import hashlib
import json
import pathlib

root = pathlib.Path.cwd()
sha = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
plugin = root / 'node_modules/@cantoo/capacitor-llama/ios/Sources/CapacitorLlamaPlugin'
reports = {}
for variant in ['baseline', 'candidate']:
    report = json.loads((root / 'reports' / ('ios-native-log-' + variant + '.json')).read_text())
    out = root / '.cache/private-native-ios' / ('probe-' + variant)
    framework = (plugin / 'capllama.xcframework/ios-arm64_x86_64-simulator/capllama.framework/capllama'
                 if variant == 'baseline' else root / '.cache/private-native-ios/packaged-simulator/capllama.framework/capllama')
    paths = {
        'probeSource': root / 'scripts/native-patches/ios-log-probe.mm',
        'wrapper': plugin / 'LlamaContext.mm', 'framework': framework,
        'executable': out / 'probe', 'fixture': root / '.cache/native-batch-fixture.json',
        'model': root / '.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf', 'runtimeLog': out / 'runtime.log',
    }
    assert report['sha256'] == {name: sha(path) for name, path in paths.items()}, 'Evidence changed'
    logs = paths['runtimeLog'].read_text()
    assert logs.count('SPEELY_IOS_PRIVACY_BEGIN') == 1 and logs.count('SPEELY_IOS_PRIVACY_END') == 1
    assert logs.index('SPEELY_IOS_PRIVACY_BEGIN') < logs.index('SPEELY_IOS_PRIVACY_END')
    assert report['exitCode'] == 0
    assert json.loads(json.loads((out / 'completion.json').read_text())['text']) == {'category': '카페'}
    markers = [s for s in ['SPEELY_PRIVATE_INPUT_7B39', 'prompt_tokens =', 'loadPrompt:'] if s in logs]
    assert markers == report['leakMarkers']
    assert report['privacyPassed'] == (not markers)
    reports[variant] = report
before, after = reports['baseline'], reports['candidate']
for name in ['probeSource', 'wrapper', 'fixture', 'model']:
    assert before['sha256'][name] == after['sha256'][name], 'Comparison input mismatch'
assert 'prompt_tokens =' in before['leakMarkers'], 'Baseline must demonstrate the detector finding a leak'
assert not after['leakMarkers'], 'Candidate still logs synthetic input'
build = json.loads((root / '.cache/private-native-ios/simulator-arm64-build.json').read_text())
assert after['sha256']['framework'] == build['binarySha256'], 'Not the compiled candidate'
print('Verified same-input baseline failure and candidate success; simulator CPU wrapper path only')

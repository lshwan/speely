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
    backup = root / '.cache/native-ios-upstream/capllama.xcframework/ios-arm64_x86_64-simulator/capllama.framework/capllama'
    if variant == 'baseline' and backup.exists():
        framework = backup
    paths = {
        'probeSource': root / 'scripts/build/native-patches/ios-log-probe.mm',
        'wrapper': (root / '.cache/capacitor-llama-source/ios/Sources/CapacitorLlamaPlugin/LlamaContext.mm'
                    if variant == 'baseline' else plugin / 'LlamaContext.mm'), 'framework': framework,
        'executable': out / 'probe', 'fixture': root / '.cache/native-batch-fixture.json',
        'model': root / '.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf', 'runtimeLog': out / 'runtime.log',
    }
    assert report['sha256'] == {name: sha(path) for name, path in paths.items()}, 'Evidence changed'
    logs = paths['runtimeLog'].read_text()
    assert logs.count('SPEELY_IOS_PRIVACY_BEGIN') == 1 and logs.count('SPEELY_IOS_PRIVACY_END') == 1
    assert logs.index('SPEELY_IOS_PRIVACY_BEGIN') < logs.index('SPEELY_IOS_PRIVACY_END')
    assert report['exitCode'] == 0
    assert json.loads(json.loads((out / 'completion.json').read_text())['text']) == {'category': '카페'}
    markers = [s for s in ['SPEELY_PRIVATE_', 'prompt_tokens =', 'loadPrompt:'] if s in logs]
    assert markers == report['leakMarkers']
    assert report['privacyPassed'] == (not markers)
    reports[variant] = report
before, after = reports['baseline'], reports['candidate']
for name in ['probeSource', 'fixture', 'model']:
    assert before['sha256'][name] == after['sha256'][name], 'Comparison input mismatch'
assert 'prompt_tokens =' in before['leakMarkers'], 'Baseline must demonstrate the detector finding a leak'
baseline_log = (root / '.cache/private-native-ios/probe-baseline/runtime.log').read_text()
for marker in ['SPEELY_PRIVATE_CALLBACK', 'SPEELY_PRIVATE_LLAMA_LOG', 'SPEELY_PRIVATE_GGML_LOG', 'SPEELY_PRIVATE_MISSING_MODEL']:
    assert marker in baseline_log, 'Baseline did not exercise wrapper leak path: ' + marker
assert not after['leakMarkers'], 'Candidate still logs synthetic input'
build = json.loads((root / '.cache/private-native-ios/simulator-arm64-build.json').read_text())
assert after['sha256']['framework'] == build['binarySha256'], 'Not the compiled candidate'
package_dir = root / '.cache/private-native-ios/packaged-simulator'
package = json.loads((package_dir / 'package-evidence.json').read_text())
xcframework = package_dir / 'capllama.xcframework'
actual_files = {str(p.relative_to(xcframework)): sha(p) for p in sorted(xcframework.rglob('*')) if p.is_file()}
assert package['files'] == actual_files, 'Packaged framework changed'
assert package['metalSourceSha256'] == sha(root / '.cache/private-native-ios/source/cpp/ggml-metal/ggml-metal.metal')
library = package_dir / 'capllama.framework/default.metallib'
packaged_library = [value for name, value in actual_files.items() if name.endswith('/default.metallib')]
assert packaged_library == [sha(library)], 'Loaded and packaged Metal libraries differ'
candidate_log = (root / '.cache/private-native-ios/probe-candidate/runtime.log').read_text()
assert f"loading '{library}'" in candidate_log and 'lm_ggml_metal_library_init: loaded in ' in candidate_log
assert 'failed to create library' not in candidate_log and 'default.metallib not found' not in candidate_log
print('Verified baseline leak, candidate input-log suppression and compiled Metal library loading; CPU inference only')

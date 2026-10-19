"""Wait for the existing training job, then convert and evaluate sequentially.

Never starts/restarts training and never changes the application's model.
"""
import datetime
import hashlib
import json
import os
from pathlib import Path
import subprocess
import time

training_report = Path('reports/multitask-training-v1-run.json')
output = Path('reports/multitask-v1-followup.json')
fused = Path('.models/multitask-lora-v1-600-fused')
gguf = Path('.models/multitask-lora-v1-600-q8.gguf')
auxiliary = Path('reports/multitask-v1-600-auxiliary.json')
verification = Path('reports/multitask-v1-600-auxiliary-verification.json')
for path in [output, fused, gguf, auxiliary, verification]:
    if path.exists():
        raise RuntimeError(f'Refusing to overwrite {path}')
with output.open('x') as stream:
    stream.write('{"status":"starting"}\n')
report = dict(status='waiting', trainingReport=str(training_report), scope='Wait for existing training, verify inputs, fuse, convert, then actual auxiliary22 evaluation. No app adoption or complete MVP claim.')

def sha(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()

def publish():
    report['updatedAt'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    temp = output.with_suffix('.tmp')
    temp.write_text(json.dumps(report, indent=2) + '\n')
    temp.replace(output)

def run(name, command, environment=None, allowed=(0,)):
    report.update(status='running', phase=name)
    publish()
    with Path(f'.cache/multitask-v1-{name}.log').open('x') as log:
        process = subprocess.Popen(command, env=environment, stdout=log, stderr=subprocess.STDOUT)
        report['phasePid'] = process.pid
        publish()
        code = process.wait()
    report.setdefault('exits', {})[name] = code
    publish()
    if code not in allowed:
        raise RuntimeError(f'{name} failed: {code}')

try:
    training = json.loads(training_report.read_text())
    pid = training.get('pid')
    if training['status'] == 'running':
        assert isinstance(pid, int) and pid > 0
        os.kill(pid, 0)  # Require an actually live job, not a stale status file.
    report['trainingPid'] = pid
    publish()
    while training['status'] == 'running':
        time.sleep(5)
        training = json.loads(training_report.read_text())
        if training['status'] == 'running':
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                # The wrapper hashes inputs after its child exits. Wait for its
                # terminal report briefly, but never restart a vanished job.
                deadline = time.monotonic() + 120
                while training['status'] == 'running' and time.monotonic() < deadline:
                    time.sleep(5)
                    training = json.loads(training_report.read_text())
                if training['status'] == 'running':
                    raise RuntimeError('Training process ended without a terminal report')
    assert training['status'] == 'completed' and training['exitCode'] == 0 and training['changed'] == []
    for path, expected in training['hashes'].items():
        assert sha(path) == expected, path
    assert sha(training['adapter']) == training['adapterSha256']
    report['trainingSha256'] = sha(training_report)
    env = dict(os.environ, HF_HUB_OFFLINE='1', HF_HUB_DISABLE_TELEMETRY='1')
    run('fuse', ['.cache/mlx-training-venv/bin/mlx_lm.fuse', '--model', '.models/training-qwen3-0.6b', '--adapter-path', str(Path(training['adapter']).parent), '--save-path', str(fused)], env)
    run('convert', ['.cache/gguf-conversion-venv/bin/python', 'node_modules/node-llama-cpp/llama/llama.cpp/convert_hf_to_gguf.py', str(fused), '--outfile', str(gguf), '--outtype', 'q8_0'], env)
    report.update(model=str(gguf), modelSha256=sha(gguf), modelBytes=gguf.stat().st_size)
    publish()
    run('auxiliary', ['npx', 'tsx', 'experiments/extraction/eval-local-auxiliary.ts'], dict(env, SPEELY_EVAL_MODEL=str(gguf), SPEELY_EVAL_REPORT=str(auxiliary)), allowed=(0, 1))
    run('verify-auxiliary', ['npx', 'tsx', 'experiments/extraction/verify-local-auxiliary.ts', str(auxiliary), str(verification)], env)
    result = json.loads(verification.read_text())
    assert result['status'] == 'verified'
    report.update(status='completed', phase='finished', auxiliaryPassed=result['passed'], auxiliaryTotal=result['total'], qualityPassed=result['qualityPassed'])
except Exception as error:
    report.update(status='failed', error=repr(error))
    raise
finally:
    publish()

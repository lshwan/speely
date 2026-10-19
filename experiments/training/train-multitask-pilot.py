"""Run one isolated local MLX pilot, preserving input hashes and terminal state."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import datetime

config_path = Path('experiments/training/multitask-all-layers-pilot.json')
config = json.loads(config_path.read_text())
report_path = Path('reports/multitask-training-v1-run.json')
if Path(config['adapter_path']).exists():
    raise RuntimeError('Refusing to reuse an adapter output directory')
with report_path.open('x') as handle:
    handle.write('{"status":"starting"}\n')

def sha(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as source:
        for block in iter(lambda: source.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()

def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()

report = dict(status='starting', startedAt=now(), scope='600 additional LoRA steps from the earlier extraction adapter, optimizer restarted. Training completion is not model quality or app adoption.')

def publish():
    report['updatedAt'] = now()
    temporary = report_path.with_suffix('.tmp')
    temporary.write_text(json.dumps(report, indent=2) + '\n')
    temporary.replace(report_path)

try:
    audit_path = Path('reports/multitask-training-v1-audit.json')
    audit = json.loads(audit_path.read_text())
    assert audit['status'] == 'completed'
    assert sha(Path(config['data']) / 'manifest.json') == audit['manifestSha256']
    for split in audit['splits']:
        assert sha(Path(config['data']) / (split['split'] + '.jsonl')) == split['sha256']
    files = [config_path, Path(__file__), audit_path, Path(config['resume_adapter_file'])]
    files += sorted(p for p in Path(config['data']).rglob('*') if p.is_file())
    files += sorted(p for p in Path(config['model']).rglob('*') if p.is_file())
    before = {str(p): sha(p) for p in files}
    command = [str(Path(sys.executable).parent / 'mlx_lm.lora'), '--config', str(config_path)]
    report.update(status='running', hashes=before, command=command)
    publish()
    environment = dict(os.environ, HF_HUB_OFFLINE='1', HF_HUB_DISABLE_TELEMETRY='1')
    process = subprocess.Popen(command, env=environment)
    report['pid'] = process.pid
    publish()
    result = process.wait()
    changed = [str(p) for p in files if sha(p) != before[str(p)]]
    report.update(exitCode=result, changed=changed, finishedAt=now())
    if result or changed:
        raise RuntimeError(f'Training failed: exit={result}, changed={changed}')
    adapter = Path(config['adapter_path']) / 'adapters.safetensors'
    assert adapter.is_file()
    report.update(status='completed', adapter=str(adapter), adapterSha256=sha(adapter))
except Exception as error:
    report.update(status='failed', error=repr(error))
    raise
finally:
    publish()

"""Serialize one fresh v4 training retry after the current baseline process exits."""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import subprocess
import time

parser = argparse.ArgumentParser()
parser.add_argument('--baseline-pid', type=int, required=True)
args = parser.parse_args()
destination = Path('reports/training-v4-1200-retry-run.json')
adapter = '.cache/extraction-lora-v4-1200-retry'
if destination.exists() or Path(adapter).exists():
    raise RuntimeError('Refusing to overwrite a previous retry')
previous = json.loads(Path('reports/training-v4-1200-run.json').read_text())
if previous['status'] != 'failed' or previous['changedSources']:
    raise RuntimeError('Require the unchanged failed run')

def identity():
    result = subprocess.run(['ps', '-p', str(args.baseline_pid), '-o', 'lstart=,command='], capture_output=True, text=True)
    return result.stdout.strip() if result.returncode == 0 else ''

original_identity = identity()
if 'experiments/training/eval-training-corpus.ts' not in original_identity:
    raise RuntimeError('Baseline PID is not the expected live evaluation')
command = [
    '.cache/mlx-training-venv/bin/mlx_lm.lora', '--model', '.models/training-qwen3-0.6b',
    '--train', '--data', '.cache/extraction-training-v4', '--iters', '1200',
    '--num-layers', '4', '--batch-size', '1', '--learning-rate', '0.00001',
    '--val-batches', '4', '--steps-per-report', '20', '--steps-per-eval', '100',
    '--save-every', '100', '--max-seq-length', '2048', '--mask-prompt', '--seed', '0',
    '--adapter-path', adapter,
]
if command[:-1] != previous['command'][:-1]:
    raise RuntimeError('Retry parameters differ from the failed run')
record = dict(status='waiting-for-baseline', baselinePid=args.baseline_pid,
              baselineIdentity=original_identity, command=command,
              sourceHashes=previous['sourceHashes'], freshStart=True,
              scope='Serialized retry; not optimizer-state resume or model adoption')

def publish():
    record['updatedAt'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    temporary = destination.with_suffix('.tmp')
    temporary.write_text(json.dumps(record, indent=2) + '\n')
    temporary.replace(destination)

def file_hash(name):
    with open(name, 'rb') as source:
        digest = hashlib.sha256()
        for chunk in iter(lambda: source.read(1024 * 1024), b''):
            digest.update(chunk)
        return digest.hexdigest()


def check_inputs():
    changed = [name for name, digest in record['sourceHashes'].items()
               if file_hash(name) != digest]
    if changed:
        raise RuntimeError(f'Training inputs changed: {changed}')

try:
    check_inputs()
    publish()
    print('Waiting for the identified baseline process', flush=True)
    while identity() == original_identity:
        time.sleep(5)
    baseline = json.loads(Path('reports/training-v4-base-corpus-eval.json').read_text())
    if baseline['status'] != 'completed' or baseline.get('changed'):
        raise RuntimeError('Baseline did not complete with unchanged inputs')
    with open('.cache/training-v4-base-corpus-verify.log', 'w') as log:
        subprocess.run(['npx', 'tsx', 'experiments/training/verify-training-corpus.ts',
                        'reports/training-v4-base-corpus-eval.json',
                        'reports/training-v4-base-corpus-verification.json'],
                       stdout=log, stderr=subprocess.STDOUT, check=True)
    check_inputs()
    record['status'] = 'training'
    publish()
    print('Baseline completed and verified; starting fresh retry', flush=True)
    with open('.cache/extraction-lora-v4-1200-retry.log', 'w') as log:
        result = subprocess.run(command, stdout=log, stderr=subprocess.STDOUT,
                                env={**os.environ, 'HF_HUB_OFFLINE': '1', 'HF_HUB_DISABLE_TELEMETRY': '1'})
    record['exitCode'] = result.returncode
    check_inputs()
    record['status'] = 'training-completed' if result.returncode == 0 else 'failed'
except Exception as error:
    record.update(status='failed', error=str(error))
finally:
    publish()
print(json.dumps(record), flush=True)
raise SystemExit(0 if record['status'] == 'training-completed' else 1)

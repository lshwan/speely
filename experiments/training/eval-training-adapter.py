"""Evaluate a local adapter against the frozen synthetic diagnostic selection."""
import argparse
parser = argparse.ArgumentParser()
parser.add_argument("--adapter", required=True)
parser.add_argument("--output", required=True)
args = parser.parse_args()
from pathlib import Path
import datetime
import hashlib
import importlib.metadata
import json
import os
import time

os.environ['HF_HUB_OFFLINE'] = '1'
os.environ['HF_HUB_DISABLE_TELEMETRY'] = '1'
from mlx_lm import load, generate
from mlx_lm.sample_utils import make_sampler

model_path = Path('.models/training-qwen3-0.6b')
adapter_path = Path(args.adapter)
if not (adapter_path / 'adapters.safetensors').is_file():
    raise RuntimeError('Adapter weights missing')
corpus_path = Path('.cache/extraction-training-v4/valid.jsonl')
baseline_path = Path('reports/extraction-layout-diagnostic.json')
output = Path(args.output)
if output.exists():
    raise RuntimeError('Refusing to overwrite an earlier diagnostic')

def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as source:
        for block in iter(lambda: source.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()

files = [str(p) for p in sorted(model_path.rglob('*')) if p.is_file()]
files += [str(p) for p in sorted(adapter_path.rglob('*')) if p.is_file()]
files += [str(corpus_path), str(baseline_path), __file__, 'domain/extraction/extraction.ts', 'domain/contracts.ts']
before = {p: sha(p) for p in files}
corpus = [json.loads(line) for line in corpus_path.read_text().splitlines()]
baseline = json.loads(baseline_path.read_text())
if baseline['status'] != 'completed' or baseline['changed'] or len(baseline['selection']) != 20:
    raise RuntimeError('Require completed 20-case layout diagnostic')
if sha(corpus_path) != baseline['hashes'][str(corpus_path)]:
    raise RuntimeError('Corpus changed since reference run')
report = dict(status='running', hashes=before, selection=baseline['selection'], results=[],
              packages={name: importlib.metadata.version(name) for name in ['mlx', 'mlx-lm', 'transformers']},
              generation=dict(temperature=0, maxTokens=1400, enableThinking=False, grammar=False),
              scope='Same 20 synthetic v4 validation cases, MLX base plus adapter without grammar. Training diagnostic only, not independent held-out accuracy or model adoption.', model=str(model_path), adapter=str(adapter_path))

def publish():
    report['updatedAt'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    temporary = output.with_suffix('.tmp')
    temporary.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(output)

publish()
try:
    model, tokenizer = load(str(model_path), adapter_path=str(adapter_path))
    for selected in report['selection']:
        entry = corpus[selected['id'] - 1]
        messages = entry['messages'][:2]
        prompt = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True, enable_thinking=False)
        start = time.monotonic()
        text = generate(model, tokenizer, prompt=prompt, max_tokens=1400, sampler=make_sampler(temp=0), verbose=False)
        report['results'].append(dict(id=selected['id'], bucket=selected['bucket'], text=text,
            promptSha256=hashlib.sha256(prompt.encode()).hexdigest(),
            userSha256=hashlib.sha256(messages[1]['content'].encode()).hexdigest(),
            elapsedSeconds=time.monotonic() - start))
        publish()
        print('Completed case', selected['id'], flush=True)
    report['changed'] = [p for p in files if sha(p) != before[p]]
    if report['changed']:
        raise RuntimeError('Diagnostic inputs changed')
    report['status'] = 'completed'
except Exception as error:
    report.update(status='failed', error=str(error))
    raise
finally:
    publish()

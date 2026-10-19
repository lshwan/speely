"""Check all synthetic multitask examples with the installed MLX chat dataset."""
import argparse
import hashlib
import json
from pathlib import Path
from transformers import AutoTokenizer
from mlx_lm.tuner.datasets import ChatDataset

parser = argparse.ArgumentParser()
parser.add_argument('--directory', default='.cache/multitask-training-v1')
parser.add_argument('--report', default='reports/multitask-training-v1-audit.json')
args = parser.parse_args()
root = Path(args.directory)
output = Path(args.report)
with output.open('x') as handle:
    handle.write('{"status":"running"}\n')
report = {'status': 'running', 'splits': [], 'scope': 'Synthetic data and token supervision integrity, not trained model accuracy.'}
digest = lambda value: hashlib.sha256(value).hexdigest()
try:
    manifest = json.loads((root / 'manifest.json').read_text())
    tokenizer = AutoTokenizer.from_pretrained('.models/training-qwen3-0.6b', local_files_only=True)
    seen = set()
    for entry in manifest['splits']:
        path = root / (entry['split'] + '.jsonl')
        body = path.read_bytes()
        assert digest(body) == entry['sha256']
        records = [json.loads(line) for line in body.splitlines()]
        dataset = ChatDataset(records, tokenizer, mask_prompt=True)
        lengths, counts = [], dict(extraction=0, mapping=0, category=0, table=0)
        for record in records:
            messages = record['messages']
            assert [m['role'] for m in messages] == ['system', 'user', 'assistant']
            raw = messages[1]['content']
            assert raw not in seen
            seen.add(raw)
            task = next(k for k, value in manifest['prompts'].items() if digest(messages[0]['content'].encode()) == value)
            ids, offset = dataset.process(record)
            prefix = tokenizer.apply_chat_template(messages[:2], add_generation_prompt=True, enable_thinking=False, return_dict=False)
            assert ids[:len(prefix)] == prefix
            assert 0 < offset <= len(prefix) < len(ids) <= 2048
            lengths.append(len(ids))
            answer = json.loads(messages[2]['content'])
            if task == 'extraction':
                assert list(answer) == ['transactions']
                for transaction in answer['transactions']:
                    assert all(value is None or value in raw for value in transaction['evidence'].values())
                counts['table' if '\t' in raw else 'extraction'] += 1
            elif task == 'mapping':
                assert set(answer) == {'merchantColumn', 'amountColumn', 'dateColumn'}
                positions = {int(line.split(':', 1)[0]) for line in raw.splitlines() if ': ' in line}
                assert all(isinstance(n, int) and (n == 0 or n in positions) for n in answer.values())
                nonzero = [n for n in answer.values() if n]
                assert len(nonzero) == len(set(nonzero))
                counts['mapping'] += 1
            else:
                assert list(answer) == ['category']
                counts['category'] += 1
        assert counts == entry['counts']
        assert len(records) == sum(counts.values())
        assert digest(path.read_bytes()) == entry['sha256']
        report['splits'].append(dict(split=entry['split'], count=len(records), counts=counts, minTokens=min(lengths), maxTokens=max(lengths), truncated=0, sha256=entry['sha256']))
    assert len(seen) == manifest['uniqueInputs']
    report.update(status='completed', uniqueInputs=len(seen), manifestSha256=digest((root / 'manifest.json').read_bytes()))
except Exception as error:
    report.update(status='failed', error=repr(error))
    raise
finally:
    output.write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report, indent=2))

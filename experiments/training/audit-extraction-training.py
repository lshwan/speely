"""Audit generated synthetic training data with the actual local tokenizer.

Run inside the MLX training environment. No network or private inputs are used.
"""
import argparse
import hashlib
import json
from pathlib import Path
from transformers import AutoTokenizer

parser = argparse.ArgumentParser()
parser.add_argument('--directory', default='.cache/extraction-training-v4')
parser.add_argument('--report', default='reports/training-v4-data-audit.json')
args = parser.parse_args()
tokenizer = AutoTokenizer.from_pretrained('.models/training-qwen3-0.6b', local_files_only=True)
expected = dict(zip(
    ['RESTAURANT', 'CAFE', 'MARKET', 'FASHION', 'TAXI', 'HOUSING', 'CLINIC', 'CINEMA', 'HOTEL', 'SERVICE'],
    ['식비', '카페', '장보기', '쇼핑', '교통', '주거', '의료', '문화', '여행', '기타'],
))
report = {'status': 'running', 'splits': []}
report_path = Path(args.report)
report_path.write_text(json.dumps(report) + '\n')
seen = set()
try:
    for split in ['train', 'valid', 'test']:
        path = Path(args.directory) / f'{split}.jsonl'
        records = [json.loads(line) for line in path.read_text().splitlines()]
        lengths, answers = [], []
        negatives = checked = 0
        for record in records:
            messages = record['messages']
            raw = messages[1]['content']
            if raw in seen:
                raise ValueError('Duplicate input across dataset splits')
            seen.add(raw)
            # Transformers versions can return BatchEncoding by default;
            # counting its keys is NOT the input token count.
            ids = tokenizer.apply_chat_template(messages, tokenize=True, return_dict=False)
            prompt_ids = tokenizer.apply_chat_template(messages[:2], tokenize=True, return_dict=False, add_generation_prompt=True)
            if not isinstance(ids, list) or not all(isinstance(t, int) for t in ids):
                raise ValueError('Expected a flat list of token IDs')
            if not 100 < len(ids) <= 2048 or not 0 < len(ids) - len(prompt_ids):
                raise ValueError('Invalid sequence length or absent answer tokens')
            lengths.append(len(ids))
            answers.append(len(ids) - len(prompt_ids))
            answer = json.loads(messages[2]['content'])
            negatives += not answer['transactions']
            for transaction in answer['transactions']:
                prefix = transaction['merchant'].split(' ')[0]
                if prefix in expected:
                    if transaction['category'] != expected[prefix]:
                        raise ValueError('Conflicting synthetic English merchant category')
                    checked += 1
                if any(value is not None and value not in raw for value in transaction['evidence'].values()):
                    raise ValueError('Unsupported evidence')
        report['splits'].append(dict(
            split=split, count=len(records), negativeCount=negatives,
            englishCategoryPairsChecked=checked, minTokens=min(lengths), maxTokens=max(lengths),
            minAnswerTokens=min(answers), maxAnswerTokens=max(answers), truncated=0,
            sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
        ))
    report.update(status='completed', uniqueInputs=len(seen))
except Exception as error:
    report.update(status='failed', error=str(error))
    raise
finally:
    report_path.write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report, indent=2))

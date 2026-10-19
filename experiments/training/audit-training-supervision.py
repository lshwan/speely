"""Inspect actual MLX supervision and teacher-forced errors on fixed synthetic cases."""
from pathlib import Path
import datetime
import hashlib
import json
import os
os.environ['HF_HUB_OFFLINE'] = '1'
os.environ['HF_HUB_DISABLE_TELEMETRY'] = '1'
import mlx.core as mx
import mlx.nn as nn
from mlx_lm import load
from mlx_lm.tuner.datasets import ChatDataset
import mlx_lm.tuner.trainer as trainer

output = Path('reports/training-supervision-audit.json')
if output.exists():
    raise RuntimeError('Refusing to overwrite earlier audit')
reference_path = Path('reports/training-mlx-layout-diagnostic.json')
reference = json.loads(reference_path.read_text())
if reference['status'] != 'completed' or reference['changed']:
    raise RuntimeError('Require completed MLX generation diagnostic')

def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as source:
        for block in iter(lambda: source.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()

hashes = {p: sha(p) for p in reference['hashes']}
if hashes != reference['hashes']:
    raise RuntimeError('Generation inputs changed')
for p in [__file__, trainer.__file__, str(reference_path)]:
    hashes[p] = sha(p)
report = dict(status='running', hashes=hashes, results=[],
    scope='Teacher-forced token diagnostics on the same 20 synthetic validation cases, not free generation accuracy, new holdout quality or a model change')

def publish():
    report['updatedAt'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    temporary = output.with_suffix('.tmp')
    temporary.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(output)

publish()
try:
    model, tokenizer = load('.models/extraction-lora-v4-1200-retry-fused')
    model.eval()
    corpus = [json.loads(line) for line in Path('.cache/extraction-training-v4/valid.jsonl').read_text().splitlines()]
    dataset = ChatDataset(corpus, tokenizer, mask_prompt=True)
    for selection in reference['selection']:
        entry = corpus[selection['id'] - 1]
        ids, offset = dataset.process(entry)
        prefix = tokenizer.apply_chat_template(entry['messages'][:2], add_generation_prompt=True, enable_thinking=False, return_dict=False)
        if ids[:len(prefix)] != prefix or not 0 < offset <= len(prefix) < len(ids) <= 2048:
            raise RuntimeError('Training prefix differs or answer is not supervised')
        # Match the installed trainer's batch padding and target-index mask.
        padded = ids + [0] * (1 + 32 * ((len(ids) + 31) // 32) - len(ids))
        batch = mx.array([padded])
        logits = model(batch[:, :-1])
        target = batch[:, 1:]
        steps = mx.arange(1, target.shape[1] + 1)
        training_mask = (steps >= offset) & (steps <= len(ids))
        generation_mask = (steps >= len(prefix)) & (steps < len(ids))
        losses = nn.losses.cross_entropy(logits, target)[0]
        predictions = mx.argmax(logits[0], axis=-1)
        loss = ((losses * training_mask).sum() / training_mask.sum()).item()
        errors = [index for index in range(len(prefix), len(ids)) if int(predictions[index - 1].item()) != ids[index]]
        first = errors[0] if errors else None
        report['results'].append(dict(id=selection['id'], bucket=selection['bucket'], prefixMatches=True,
            trainingOffset=offset, generationOffset=len(prefix), sequenceTokens=len(ids),
            trainingTokenCount=int(training_mask.sum().item()),
            postPrefixTokenCount=int(generation_mask.sum().item()), teacherForcedLoss=loss,
            postPrefixWrongTokens=len(errors), firstWrongIndex=first,
            firstExpected=tokenizer.decode([ids[first]]) if first is not None else None,
            firstPredicted=tokenizer.decode([int(predictions[first-1].item())]) if first is not None else None))
        publish()
        print(selection['id'], 'loss', round(loss, 4), 'wrong tokens', len(errors), flush=True)
    report['changed'] = [p for p, digest in hashes.items() if sha(p) != digest]
    if report['changed']:
        raise RuntimeError('Audit inputs changed')
    report['status'] = 'completed'
except Exception as error:
    report.update(status='failed', error=str(error))
    raise
finally:
    publish()

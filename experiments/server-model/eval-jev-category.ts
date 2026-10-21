// Opt-in CLI evaluation only. Fixed synthetic fixtures; never loads private card files.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { z } from 'zod';
import { auxiliaryCategories } from '../corpus/local-auxiliary';
import { tableCategoryPrompt } from '../../domain/extraction/table-category';
import { categorySchema } from '../../domain/contracts';
import { jevModel } from '../../domain/jev-model';
import { categoryCriteria, categoryExamplesVersion } from '../../domain/jev-category-examples';
const corpus = '.cache/multitask-training-v1/test.jsonl';
const body = await readFile(corpus, 'utf8');
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
assert.equal(sha(body), '07dcc1376dbf1d181ce3b2275e96c9dfa68a4e7bd5d8de8a9074cbc22739bca1');
const probes = [
  ...auxiliaryCategories.map(probe => ({
    id: probe.id,
    suite: 'auxiliary',
    merchant: probe.merchant,
    expected: probe.expected.category,
  })),
  ...body
    .trim()
    .split('\n')
    .map((line, index) => ({ row: JSON.parse(line), index }))
    .filter(({ row }) => row.messages[0].content === tableCategoryPrompt)
    .map(({ row, index }) => ({
      id: String(index + 1),
      suite: 'heldout',
      merchant: JSON.parse(row.messages[1].content.replace(/\n\/no_think$/, '')).merchant as string,
      expected: categorySchema.parse(JSON.parse(row.messages[2].content).category),
    })),
];
assert.equal(probes.length, 74);
assert.equal(new Set(probes.map(probe => probe.merchant)).size, 74);
const instructions = tableCategoryPrompt
  .replace('JSON 하나만 출력하세요. /no_think', '제시된 선택지 중 카테고리 하나를 선택하세요.')
  .trim();
const withExamples = process.argv.includes('--examples');
const criteria = withExamples
  ? categoryCriteria
  : Object.fromEntries(categorySchema.options.map(category => [category, null]));
const probability = z.number().min(0).max(1);
const schema = z.object({
  model: z.string(),
  answers: z.object({
    category: z.object({
      type: z.literal('choice'),
      choice: categorySchema,
      confidence: probability,
      probabilities: z.record(z.string(), probability),
    }),
  }),
  usage: z.object({
    input_tokens: z.number().int().nonnegative(),
    output_tokens: z.number().int().nonnegative(),
  }),
});
if (process.argv.includes('--validate-fixtures')) {
  console.log(JSON.stringify({ total: 74, auxiliary: 14, heldout: 60, requests: 0 }));
  process.exit(0);
}
const key = process.env.TYPESAFE_API_KEY;
assert(key, 'TYPESAFE_API_KEY is required');
const path = process.env.SPEELY_JEV_REPORT;
assert(path, 'Explicit SPEELY_JEV_REPORT required');
const files = [
  'experiments/server-model/eval-jev-category.ts',
  'experiments/corpus/local-auxiliary.ts',
  'domain/extraction/table-category.ts',
  'domain/contracts.ts',
  'domain/jev-category-examples.ts',
  corpus,
];
const fingerprints = async () =>
  Object.fromEntries(
    await Promise.all(files.map(async file => [file, sha(await readFile(file, 'utf8'))])),
  );
const before = await fingerprints();
const results: Array<Record<string, any>> = [];
const report: Record<string, any> = {
  status: 'running',
  startedAt: new Date().toISOString(),
  scope:
    'Actual Jev API classification on 74 synthetic merchant-only cases. No extraction, private statements, production integration or issuer qualification.',
  model: jevModel,
  examples: withExamples ? categoryExamplesVersion : null,
  endpoint: 'https://api.typesafe.ai/v1/systemone',
  instructions,
  criteria,
  hashes: before,
  results,
};
await writeFile(path, JSON.stringify(report) + '\n', { flag: 'wx' });
const publish = async () => {
  await writeFile(path + '.tmp', JSON.stringify(report, null, 2) + '\n');
  await rename(path + '.tmp', path);
};
try {
  for (const probe of probes) {
    const start = Date.now();
    const response = await fetch(report.endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: report.model,
        state: { merchant: probe.merchant },
        questions: { category: { type: 'choice', instructions, criteria } },
      }),
      signal: AbortSignal.timeout(45000),
    });
    if (!response.ok)
      throw new Error(
        `Jev HTTP ${response.status} at ${probe.suite}/${probe.id}; stopped without retries`,
      );
    const parsed = schema.parse(await response.json());
    const answer = parsed.answers.category;
    assert.equal(parsed.model, report.model);
    assert.deepEqual(Object.keys(answer.probabilities).sort(), [...categorySchema.options].sort());
    assert(
      Math.abs(Object.values(answer.probabilities).reduce((sum, value) => sum + value, 0) - 1) <
        0.02,
    );
    assert(
      answer.probabilities[answer.choice] >=
        Math.max(...Object.values(answer.probabilities)) - 1e-6,
    );
    const correct = answer.choice === probe.expected;
    results.push({
      ...probe,
      actual: answer.choice,
      correct,
      confidence: answer.confidence,
      probabilities: answer.probabilities,
      model: parsed.model,
      usage: parsed.usage,
      elapsedMs: Date.now() - start,
    });
    await publish();
    console.log(`${results.length}/74 ${probe.suite}/${probe.id} ${correct ? 'PASS' : 'FAIL'}`);
  }
  const after = await fingerprints();
  report.changed = files.filter(file => before[file] !== after[file]);
  report.metrics = Object.fromEntries(
    ['auxiliary', 'heldout'].map(suite => [
      suite,
      {
        passed: results.filter(result => result.suite === suite && result.correct).length,
        total: results.filter(result => result.suite === suite).length,
      },
    ]),
  );
  report.otherRate = results.filter(result => result.actual === '기타').length / results.length;
  report.passed = results.filter(result => result.correct).length;
  report.total = results.length;
  report.usage = results.reduce(
    (usage, result) => ({
      input_tokens: usage.input_tokens + result.usage.input_tokens,
      output_tokens: usage.output_tokens + result.usage.output_tokens,
    }),
    { input_tokens: 0, output_tokens: 0 },
  );
  const times = results.map(result => result.elapsedMs).sort((earlier, later) => earlier - later);
  report.latencyMs = {
    median: times[Math.floor(times.length / 2)],
    p95: times[Math.ceil(times.length * 0.95) - 1],
    total: times.reduce((sum, time) => sum + time, 0),
  };
  report.estimatedUsd = (report.usage.input_tokens * 0.042) / 1e6;
  report.priceSource =
    'https://docs.typesafe.ai/models; $0.042 per million input tokens, checked 2026-09-23; not billing confirmation';
  report.status = 'completed';
  report.finishedAt = new Date().toISOString();
  report.successful = report.passed === 74 && !report.changed.length;
  if (!report.successful) process.exitCode = 1;
} catch (error) {
  report.status = 'failed';
  report.error =
    error instanceof Error ? error.message.replaceAll(key, '[REDACTED]') : 'Evaluation failed';
  process.exitCode = 1;
} finally {
  await publish();
}

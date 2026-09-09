import { getLlama, LlamaChatSession, resolveModelFile } from 'node-llama-cpp';
import { mkdir, writeFile, stat, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { extractionPrompt, extractionMaxTokens, extractionUserMessage, parseExtraction, validateEvidence } from '../shared/extraction';
import { extractionCases } from '../tests/fixtures/extraction';
import {extractionHoldoutCases} from '../tests/fixtures/extraction-holdout';
import { extractionGrammarSchema,compactGbnf } from './extraction-grammar';

await mkdir('.models', { recursive: true });
await mkdir('reports', { recursive: true });
const prompt=process.env.SPEELY_EVAL_PROMPT?await readFile(process.env.SPEELY_EVAL_PROMPT,'utf8'):extractionPrompt;
const reportPath=process.env.SPEELY_EVAL_REPORT??'reports/local-model-eval.json';
const modelUri = process.env.SPEELY_EVAL_MODEL ?? 'hf:Qwen/Qwen3-0.6B-GGUF:Q8_0';
console.log('Resolving local model:', modelUri);
const modelPath = await resolveModelFile(modelUri, resolve('.models'));
const started = performance.now();
const llama = await getLlama();
// Evaluation-only ordering candidate: preserve every field constraint, but ask
// for source evidence before normalized values. The app grammar is unchanged.
const fieldOrder=process.env.SPEELY_EVAL_FIELD_ORDER??'default';
if(!['default','evidence-first'].includes(fieldOrder))throw new Error('Unknown extraction field order');
const evaluationSchema=structuredClone(extractionGrammarSchema);
if(fieldOrder==='evidence-first'){
  const items=evaluationSchema.properties?.transactions as unknown as {items:{properties:Record<string,unknown>;required:string[]}};
  if(!items?.items?.properties?.evidence||!Array.isArray(items.items.required))throw new Error('Extraction schema shape changed');
  const {evidence,...rest}=items.items.properties;
  items.items.properties={evidence,...rest};
  items.items.required=['evidence',...items.items.required.filter(key=>key!=='evidence')];
}
const schemaGrammar = await llama.createGrammarForJsonSchema(evaluationSchema);
const grammar = await llama.createGrammar({grammar:compactGbnf(schemaGrammar.grammar)});
const model = await llama.loadModel({ modelPath });
const context = await model.createContext({ contextSize: 4096, sequences: 1 });
const loadMs = Math.round(performance.now() - started);
const results = [];
const suite=process.env.SPEELY_EVAL_SUITE==='all'?'all':process.env.SPEELY_EVAL_SUITE==='holdout'?'holdout':'development';
const cases=(suite==='all'?[...extractionCases,...extractionHoldoutCases]:suite==='holdout'?extractionHoldoutCases:extractionCases).filter(t=>!process.env.SPEELY_EVAL_CASE||t.id===process.env.SPEELY_EVAL_CASE);
if(!cases.length)throw new Error('No evaluation cases selected');
for (const test of cases) {
  const session = new LlamaChatSession({ contextSequence: context.getSequence(), systemPrompt: prompt });
  const start = performance.now();
  let output = '';
  try {
    output = await session.prompt(extractionUserMessage(test.raw), {
      maxTokens: extractionMaxTokens, temperature: 0, grammar, budgets:{thoughtTokens:0}, signal: AbortSignal.timeout(120000),
    });
    const parsed = parseExtraction(output);
    const first = parsed.transactions[0];
    const expected = test.expected;
    const evidenceIssues=parsed.transactions.map(t=>validateEvidence(t,test.raw));
    const correct = parsed.transactions.length === expected.count &&
      (!('amount' in expected) || first?.amount === expected.amount) &&
      (!('merchant' in expected) || first?.merchant === expected.merchant) &&
      (!('date' in expected) || first?.date === expected.date) &&
      (!('kind' in expected) || first?.kind === expected.kind) &&
      (!('installments' in expected) || first?.installments === expected.installments) &&
      evidenceIssues.every(issues=>issues.every(issue=>issue==='date:missing'&&'date' in expected&&expected.date===null));
    results.push({ id: test.id, provenance: test.provenance, correct,
      elapsedMs: Math.round(performance.now() - start), output: parsed,
      evidenceIssues });
    console.log(test.id, correct ? 'PASS' : 'FAIL', results.at(-1)?.elapsedMs, 'ms');
    if(!correct)console.log(JSON.stringify({output:parsed,evidenceIssues}));
  } catch (error) {
    results.push({ id: test.id, provenance: test.provenance, correct: false, elapsedMs: Math.round(performance.now() - start), error: String(error), output });
    console.log(test.id, 'FAIL', String(error));
  } finally { session.dispose({ disposeSequence: true }); }
}
const fingerprint=(value:string)=>createHash('sha256').update(value).digest('hex');
const report = { protocol:'app-source-v1', suite,fieldOrder, promptSha256:fingerprint(prompt),grammarSha256:fingerprint(grammar.grammar),fixturesSha256:fingerprint(JSON.stringify(cases)),generation:{temperature:0,maxTokens:extractionMaxTokens,contextSize:4096,thoughtTokens:0},createdAt: new Date().toISOString(), modelUri, runtime: 'node-llama-cpp 3.18.1',
  device: `${process.platform}/${process.arch}; desktop smoke evaluation, not mobile qualification`,
  modelBytes: (await stat(modelPath)).size, loadMs, rssBytes: process.memoryUsage().rss,
  passed: results.filter(r => r.correct).length, total: results.length, results };
await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
await context.dispose();
await model.dispose();
await llama.dispose();
console.log(`Evaluation: ${report.passed}/${report.total}; ${reportPath}`);
if (report.passed !== report.total) process.exitCode = 1;

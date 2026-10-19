import {sourceEvidenceGrammar} from './source-evidence-grammar';
import {sourceCopyMerchantGrammar} from './source-copy-grammar';
import {hasYearPrefix} from '../../shared/extraction/extraction-year';
import { getLlama, LlamaChatSession, QwenChatWrapper, resolveModelFile } from 'node-llama-cpp';
import { mkdir, writeFile, stat, readFile, rename } from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { extractionPrompt, extractionMaxTokens, extractionUserMessage, parseExtraction, validateEvidence } from '../../shared/extraction/extraction';
import { extractionCases } from '../corpus/extraction';
import {extractionDateCases} from '../corpus/extraction-dates';
import {extractionNameCases} from '../corpus/extraction-names';
import {extractionHoldoutCases} from '../corpus/extraction-holdout';
import { extractionGrammarSchema,compactGbnf,withoutDateSchema } from '../../shared/extraction/extraction-grammar';

await mkdir('.models', { recursive: true });
await mkdir('reports', { recursive: true });
const reportPath=process.env.SPEELY_EVAL_REPORT??'reports/local-model-eval.json';
const startedAt=new Date().toISOString();
const cleanup:Array<()=>Promise<void>>=[];
let progress:Record<string,unknown>={protocol:'app-source-v2',startedAt,status:'running',successful:false,results:[]};
async function publish(){const temp=reportPath+`.${process.pid}.tmp`;await writeFile(temp,JSON.stringify(progress,null,2)+'\n');await rename(temp,reportPath);}
async function digest(path:string){const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);return hash.digest('hex');}
const selectedSources=['experiments/extraction/eval-local.ts','shared/extraction/extraction-grammar.ts','experiments/extraction/source-copy-grammar.ts','experiments/extraction/source-evidence-grammar.ts','shared/extraction/extraction.ts','shared/extraction/extraction-year.ts','shared/contracts.ts','experiments/corpus/extraction.ts','experiments/corpus/extraction-holdout.ts','experiments/corpus/extraction-dates.ts','experiments/corpus/extraction-names.ts','package.json','package-lock.json',...(process.env.SPEELY_EVAL_PROMPT?[process.env.SPEELY_EVAL_PROMPT]:[])];
async function sources(){return Object.fromEntries(await Promise.all(selectedSources.map(async path=>[path,await digest(path)])));}
// Publish before reading model/prompt inputs so startup failures replace old success.
await publish();
try{
const sourceBefore=await sources();
const thoughtTokens=Number(process.env.SPEELY_EVAL_THOUGHT_TOKENS??0);
if(!Number.isInteger(thoughtTokens)||thoughtTokens<0||thoughtTokens>1024)throw Error('Thought budget must be an integer between 0 and 1024');
const basePrompt=process.env.SPEELY_EVAL_PROMPT?await readFile(process.env.SPEELY_EVAL_PROMPT,'utf8'):extractionPrompt;
const prompt=thoughtTokens>0?basePrompt.replaceAll('/no_think','/think'):basePrompt;
const maxTokens=extractionMaxTokens+thoughtTokens;
const unconstrained=process.env.SPEELY_EVAL_UNCONSTRAINED==='1';
const freshContext=process.env.SPEELY_EVAL_FRESH_CONTEXT==='1';
const discourageThoughts=process.env.SPEELY_EVAL_DISCOURAGE_THOUGHTS==='1';
const modelUri = process.env.SPEELY_EVAL_MODEL ?? 'hf:Qwen/Qwen3-0.6B-GGUF:Q8_0';
console.log('Resolving local model:', modelUri);
// Explicit local paths are relative to the project, as documented. The model
// resolver otherwise prefixes .models again and looks in .models/.models.
const modelReference=/^(?:hf|https?):/.test(modelUri)?modelUri:resolve(modelUri);
const modelPath = await resolveModelFile(modelReference, resolve('.models'));
const modelBefore=await digest(modelPath);
progress={...progress,model:{path:modelPath,sha256:modelBefore,bytes:(await stat(modelPath)).size},selectedSourceHashes:sourceBefore};await publish();
const started = performance.now();
const llama = await getLlama();cleanup.unshift(()=>llama.dispose());
// Evaluation-only ordering candidate: preserve every field constraint, but ask
// for source evidence before normalized values. The app grammar is unchanged.
const fieldOrder=process.env.SPEELY_EVAL_FIELD_ORDER??'default';
if(!['default','evidence-first'].includes(fieldOrder))throw new Error('Unknown extraction field order');
const evaluationSchema=structuredClone(extractionGrammarSchema);
const dateFormat=process.env.SPEELY_EVAL_DATE_FORMAT==='1';
if(dateFormat){
  const transaction=evaluationSchema.properties!.transactions as unknown as {items:{properties:Record<string,unknown>}};
  // The runtime adapter supports format:date, but ignores Zod's pattern.
  // Evidence remains source text; calendar validity still uses the app schema.
  transaction.items.properties.date={oneOf:[{type:'string',format:'date'},{type:'null'}]};
}

if(fieldOrder==='evidence-first'){
  const items=evaluationSchema.properties?.transactions as unknown as {items:{properties:Record<string,unknown>;required:string[]}};
  if(!items?.items?.properties?.evidence||!Array.isArray(items.items.required))throw new Error('Extraction schema shape changed');
  const {evidence,...rest}=items.items.properties;
  items.items.properties={evidence,...rest};
  items.items.required=['evidence',...items.items.required.filter(key=>key!=='evidence')];
}
const schemaGrammar = await llama.createGrammarForJsonSchema(evaluationSchema);
const grammar = await llama.createGrammar({grammar:compactGbnf(schemaGrammar.grammar)});
const evidenceCopy=process.env.SPEELY_EVAL_EVIDENCE_COPY==='1';
const sourceCopy=process.env.SPEELY_EVAL_SOURCE_COPY==='1';
const yearGate=process.env.SPEELY_EVAL_YEAR_GATE!=='0';
const noYearGrammar=yearGate?await llama.createGrammar({grammar:compactGbnf((await llama.createGrammarForJsonSchema(withoutDateSchema(evaluationSchema))).grammar)}):null;
const model = await llama.loadModel({ modelPath });cleanup.unshift(()=>model.dispose());
const context = freshContext?null:await model.createContext({ contextSize: 4096, sequences: 1 });if(context)cleanup.unshift(()=>context.dispose());
const loadMs = Math.round(performance.now() - started);
const results = [];
const suite=process.env.SPEELY_EVAL_SUITE==='names'?'names':process.env.SPEELY_EVAL_SUITE==='dates'?'dates':process.env.SPEELY_EVAL_SUITE==='all'?'all':process.env.SPEELY_EVAL_SUITE==='holdout'?'holdout':'development';
const cases=(suite==='names'?extractionNameCases:suite==='dates'?extractionDateCases:suite==='all'?[...extractionCases,...extractionHoldoutCases]:suite==='holdout'?extractionHoldoutCases:extractionCases).filter(t=>!process.env.SPEELY_EVAL_CASE||t.id===process.env.SPEELY_EVAL_CASE);
if(!cases.length)throw new Error('No evaluation cases selected');
progress={...progress,suite,fieldOrder,sourceCopy,expectedTotal:cases.length};await publish();
for (const test of cases) {
  const caseContext=context??await model.createContext({contextSize:4096,sequences:1});
  const session = new LlamaChatSession({ contextSequence: caseContext.getSequence(), systemPrompt: prompt, ...(discourageThoughts?{chatWrapper:new QwenChatWrapper({thoughts:'discourage'})}:{}) });
  const start = performance.now();
  let output = '';
  const segmentTokens:Record<string,number>={};
  let selectedGrammarSha256:string|null=null;
  try {
    const baseGrammar=noYearGrammar&&!hasYearPrefix(test.raw)?noYearGrammar:grammar;
    let selectedGrammar=sourceCopy?await llama.createGrammar({grammar:sourceCopyMerchantGrammar(baseGrammar.grammar,test.raw)}):baseGrammar;
    if(evidenceCopy)selectedGrammar=await llama.createGrammar({grammar:sourceEvidenceGrammar(selectedGrammar.grammar,test.raw)});
    selectedGrammarSha256=unconstrained?null:createHash('sha256').update(selectedGrammar.grammar).digest('hex');
    output = await session.prompt(thoughtTokens>0?test.raw+'\n/think':extractionUserMessage(test.raw), {
      maxTokens, temperature: 0, grammar:unconstrained?undefined:selectedGrammar, budgets:{thoughtTokens},
      onResponseChunk:chunk=>{const key=chunk.type==='segment'?chunk.segmentType:'response';segmentTokens[key]=(segmentTokens[key]??0)+chunk.tokens.length;}, signal: AbortSignal.timeout(120000),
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
    results.push({ id: test.id, provenance: test.provenance, correct,segmentTokens,selectedGrammarSha256,
      elapsedMs: Math.round(performance.now() - start), output: parsed,
      evidenceIssues });
    console.log(test.id, correct ? 'PASS' : 'FAIL', results.at(-1)?.elapsedMs, 'ms');
    if(!correct)console.log(JSON.stringify({output:parsed,evidenceIssues}));
  } catch (error) {
    results.push({ id: test.id, provenance: test.provenance, correct: false,segmentTokens,selectedGrammarSha256, elapsedMs: Math.round(performance.now() - start), error: String(error), output });
    console.log(test.id, 'FAIL', String(error));
  } finally { session.dispose({ disposeSequence: true }); if(freshContext)await caseContext.dispose(); }
  progress={...progress,results};await publish();
}
const fingerprint=(value:string)=>createHash('sha256').update(value).digest('hex');
const report = { protocol:'app-source-v2', suite,fieldOrder,yearGate,sourceCopy,unconstrained,discourageThoughts,dateFormat,freshContext,evidenceCopy,noYearGrammarSha256:noYearGrammar?fingerprint(noYearGrammar.grammar):null, promptSha256:fingerprint(prompt),grammarSha256:fingerprint(grammar.grammar),fixturesSha256:fingerprint(JSON.stringify(cases)),generation:{temperature:0,maxTokens,contextSize:4096,thoughtTokens},createdAt: new Date().toISOString(), modelUri, runtime: 'node-llama-cpp 3.18.1',
  device: `${process.platform}/${process.arch}; desktop smoke evaluation, not mobile qualification`,
  modelBytes: (await stat(modelPath)).size, loadMs, rssBytes: process.memoryUsage().rss,
  passed: results.filter(r => r.correct).length, total: results.length, results };
while(cleanup.length)await cleanup.shift()!();
const sourceAfter=await sources(),modelAfter=await digest(modelPath);
const changedSources=selectedSources.filter(path=>sourceBefore[path]!==sourceAfter[path]);
const modelUnchanged=modelBefore===modelAfter;
const successful=report.passed===cases.length&&report.total===cases.length&&changedSources.length===0&&modelUnchanged;
progress={...progress,...report,status:'completed',finishedAt:new Date().toISOString(),successful,changedSources,modelUnchanged,host:{platform:process.platform,arch:process.arch,node:process.version}};
await publish();
console.log(`Evaluation: ${report.passed}/${report.total}; ${reportPath}`);
if(!successful)process.exitCode=1;
}catch(error){
  progress={...progress,status:'failed',finishedAt:new Date().toISOString(),successful:false,error:String(error)};
  await publish();throw error;
}finally{
  const errors=[];
  while(cleanup.length){try{await cleanup.shift()!();}catch(error){errors.push(String(error));}}
  if(errors.length){progress={...progress,status:'failed',successful:false,cleanupErrors:errors};await publish();process.exitCode=1;}
}

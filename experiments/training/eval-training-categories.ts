// Synthetic v2 held-out category regression only; not issuer qualification.
import {getLlama,LlamaChatSession} from 'node-llama-cpp';
import {readFile,writeFile,rename,mkdir} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {extractionPrompt,extractionMaxTokens,parseExtraction,validateEvidence} from '../../domain/extraction/extraction';
import {hasYearPrefix} from '../../domain/extraction/extraction-year';
import {extractionGrammarSchema,compactGbnf,withoutDateSchema} from '../../domain/extraction/extraction-grammar';
const reportPath=process.env.SPEELY_EVAL_REPORT??'reports/training-categories.json';
const modelPath=resolve(process.env.SPEELY_EVAL_MODEL??'.models/extraction-training-base-q8.gguf');
const corpus='.cache/extraction-training-v2/test.jsonl';
const files=[modelPath,corpus,'experiments/training/eval-training-categories.ts','domain/extraction/extraction-grammar.ts','domain/extraction/extraction.ts','domain/extraction/extraction-year.ts','domain/contracts.ts','package-lock.json'];
async function digest(path:string){const h=createHash('sha256');for await(const b of createReadStream(path))h.update(b);return h.digest('hex');}
const fingerprints=()=>Promise.all(files.map(async f=>[f,await digest(f)] as const)).then(Object.fromEntries);
let report:Record<string,unknown>={startedAt:new Date().toISOString(),status:'running',successful:false,scope:'Ten synthetic category probes from v2 test split; shared training layout families; no mobile or issuer qualification'};
await mkdir('reports',{recursive:true});
async function publish(){const tmp=reportPath+'.tmp';await writeFile(tmp,JSON.stringify(report,null,2)+'\n');await rename(tmp,reportPath);}
await publish();const cleanup:Array<()=>Promise<void>>=[];
try{
 const before=await fingerprints();report={...report,hashes:before};await publish();
 const cases=new Map<string,{input:string;expected:ReturnType<typeof parseExtraction>['transactions'][number]}>();
 for(const line of (await readFile(corpus,'utf8')).trim().split('\n')){
  const row=JSON.parse(line),expected=parseExtraction(row.messages[2].content).transactions;
  if(expected.length===1&&!cases.has(expected[0].category))cases.set(expected[0].category,{input:row.messages[1].content,expected:expected[0]});
 }
 if(cases.size!==10)throw Error('Expected all ten categories');
 const llama=await getLlama();cleanup.unshift(()=>llama.dispose());
 const grammar=await llama.createGrammar({grammar:compactGbnf((await llama.createGrammarForJsonSchema(extractionGrammarSchema)).grammar)});
 const noYear=await llama.createGrammar({grammar:compactGbnf((await llama.createGrammarForJsonSchema(withoutDateSchema(extractionGrammarSchema))).grammar)});
 const model=await llama.loadModel({modelPath});cleanup.unshift(()=>model.dispose());
 const context=await model.createContext({contextSize:4096,sequences:1});cleanup.unshift(()=>context.dispose());
 const results=[];
 for(const [category,{input,expected}] of cases){
  const session=new LlamaChatSession({contextSequence:context.getSequence(),systemPrompt:extractionPrompt});
  try{
   const output=await session.prompt(input,{temperature:0,maxTokens:extractionMaxTokens,grammar:hasYearPrefix(input)?grammar:noYear,budgets:{thoughtTokens:0},signal:AbortSignal.timeout(120000)});
   const parsed=parseExtraction(output),actual=parsed.transactions[0];
   const fields=['issuer','merchant','amount','currency','date','time','kind','installments','category'] as const;
   const mismatch=fields.filter(key=>actual?.[key]!==expected[key]);
   const evidenceIssues=parsed.transactions.flatMap(t=>validateEvidence(t,input).filter(issue=>!(issue==='date:missing'&&expected.date===null)));
   results.push({category,correct:parsed.transactions.length===1&&!mismatch.length&&!evidenceIssues.length,categoryCorrect:parsed.transactions.length===1&&actual?.category===category,mismatch,evidenceIssues,output:parsed});
  }catch(error){results.push({category,correct:false,categoryCorrect:false,error:String(error)});}
  finally{session.dispose({disposeSequence:true});}
  report={...report,results};await publish();console.log(category,results.at(-1)?.correct?'PASS':'FAIL');
 }
 while(cleanup.length)await cleanup.shift()!();
 const after=await fingerprints(),changed=files.filter(f=>before[f]!==after[f]);
 const passed=results.filter(r=>r.correct).length;
 report={...report,status:'completed',finishedAt:new Date().toISOString(),passed,total:results.length,categoryPassed:results.filter(r=>r.categoryCorrect).length,changed,successful:passed===10&&!changed.length};await publish();
 if(!report.successful)process.exitCode=1;
}catch(error){report={...report,status:'failed',error:String(error),successful:false};await publish();process.exitCode=1;}
finally{while(cleanup.length)await cleanup.shift()!();}

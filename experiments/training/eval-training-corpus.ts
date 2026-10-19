// Full synthetic test-split evaluation, including negative controls. Not issuer qualification.
import {getLlama,LlamaChatSession,QwenChatWrapper} from 'node-llama-cpp';
import {readFile,writeFile,rename,mkdir} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {extractionPrompt,extractionMaxTokens,parseExtraction,validateEvidence} from '../../shared/extraction/extraction';
import {hasYearPrefix} from '../../shared/extraction/extraction-year';
import {extractionGrammarSchema,compactGbnf,withoutDateSchema} from '../../shared/extraction/extraction-grammar';
const reportPath=process.env.SPEELY_EVAL_REPORT??'reports/training-corpus.json';
const modelPath=resolve(process.env.SPEELY_EVAL_MODEL??'.models/extraction-training-base-q8.gguf');
const corpus='.cache/extraction-training-v4/test.jsonl';
// Match the existing eval-local diagnostic without changing the app default.
const discourageThoughts=process.env.SPEELY_EVAL_DISCOURAGE_THOUGHTS==='1';
const promptPath=process.env.SPEELY_EVAL_PROMPT;
const files=[modelPath,corpus,'experiments/training/eval-training-corpus.ts','shared/extraction/extraction-grammar.ts','shared/extraction/extraction.ts','shared/extraction/extraction-year.ts','shared/contracts.ts','package-lock.json',...(promptPath?[promptPath]:[])];
async function digest(path:string){const h=createHash('sha256');for await(const b of createReadStream(path))h.update(b);return h.digest('hex');}
const fingerprints=()=>Promise.all(files.map(async f=>[f,await digest(f)] as const)).then(Object.fromEntries);
let report:Record<string,unknown>={startedAt:new Date().toISOString(),status:'running',successful:false,scope:'All 240 synthetic v4 test examples, including 48 negative controls; shared training layout families; no mobile or issuer qualification'};
await mkdir('reports',{recursive:true});
async function publish(){const tmp=reportPath+'.tmp';await writeFile(tmp,JSON.stringify(report,null,2)+'\n');await rename(tmp,reportPath);}
await publish();const cleanup:Array<()=>Promise<void>>=[];
try{
 const before=await fingerprints();report={...report,hashes:before};await publish();
 const prompt=promptPath?await readFile(promptPath,'utf8'):extractionPrompt;
 const cases=(await readFile(corpus,'utf8')).trim().split('\n').map((line,index)=>{
  const row=JSON.parse(line);
  return {id:index+1,input:String(row.messages[1].content),expected:parseExtraction(row.messages[2].content).transactions};
 });
 if(cases.length!==240||cases.filter(row=>row.expected.length===0).length!==48)throw Error('Expected frozen v4 test split with 240 cases and 48 negative controls');
 report={...report,expectedTotal:cases.length,discourageThoughts,promptPath:promptPath??null,promptSha256:createHash('sha256').update(prompt).digest('hex'),generation:{temperature:0,maxTokens:extractionMaxTokens,contextSize:4096,thoughtTokens:0}};await publish();
 const llama=await getLlama();cleanup.unshift(()=>llama.dispose());
 const grammar=await llama.createGrammar({grammar:compactGbnf((await llama.createGrammarForJsonSchema(extractionGrammarSchema)).grammar)});
 const noYear=await llama.createGrammar({grammar:compactGbnf((await llama.createGrammarForJsonSchema(withoutDateSchema(extractionGrammarSchema))).grammar)});
 const model=await llama.loadModel({modelPath});cleanup.unshift(()=>model.dispose());
 const context=await model.createContext({contextSize:4096,sequences:1});cleanup.unshift(()=>context.dispose());
 const results=[];
 for(const {id,input,expected} of cases){
  const session=new LlamaChatSession({contextSequence:context.getSequence(),systemPrompt:prompt,...(discourageThoughts?{chatWrapper:new QwenChatWrapper({thoughts:'discourage'})}:{})});
  try{
   const output=await session.prompt(input,{temperature:0,maxTokens:extractionMaxTokens,grammar:hasYearPrefix(input)?grammar:noYear,budgets:{thoughtTokens:0},signal:AbortSignal.timeout(120000)});
   const parsed=parseExtraction(output);
   const fields=['issuer','merchant','amount','currency','date','time','kind','installments','category'] as const;
   const mismatch=expected.flatMap((row,index)=>fields.filter(key=>parsed.transactions[index]?.[key]!==row[key]).map(key=>`${index}:${key}`));
   const evidenceIssues=parsed.transactions.flatMap((row,index)=>validateEvidence(row,input).filter(issue=>!(issue==='date:missing'&&expected[index]?.date===null)));
   results.push({id,negative:expected.length===0,correct:parsed.transactions.length===expected.length&&!mismatch.length&&!evidenceIssues.length,mismatch,evidenceIssues,output:parsed});
  }catch(error){results.push({id,negative:expected.length===0,correct:false,error:String(error)});}
  finally{session.dispose({disposeSequence:true});}
  report={...report,results};await publish();console.log(id,results.at(-1)?.correct?'PASS':'FAIL');
 }
 while(cleanup.length)await cleanup.shift()!();
 const after=await fingerprints(),changed=files.filter(f=>before[f]!==after[f]);
 const passed=results.filter(r=>r.correct).length;
 report={...report,status:'completed',finishedAt:new Date().toISOString(),passed,total:results.length,negativePassed:results.filter(r=>r.negative&&r.correct).length,negativeTotal:results.filter(r=>r.negative).length,changed,successful:passed===cases.length&&!changed.length};await publish();
 if(!report.successful)process.exitCode=1;
}catch(error){report={...report,status:'failed',error:String(error),successful:false};await publish();process.exitCode=1;}
finally{while(cleanup.length)await cleanup.shift()!();}

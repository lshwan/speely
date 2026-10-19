// Actual desktop GGUF evaluation. Shared synthetic families, not issuer qualification.
import {getLlama,LlamaChatSession,QwenChatWrapper} from 'node-llama-cpp';
import {readFile,writeFile,rename} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {extractionPrompt,parseExtraction,validateEvidence,extractionMaxTokens} from '../../domain/extraction/extraction';
import {hasYearPrefix} from '../../domain/extraction/extraction-year';
import {tableMappingPrompt,tableMappingGrammar,tableMappingSchema,validateTableMapping} from '../../domain/extraction/table-mapping';
import {tableCategoryPrompt,tableCategoryGrammar,tableCategorySchema} from '../../domain/extraction/table-category';
import {extractionGrammarSchema,compactGbnf,withoutDateSchema} from '../../domain/extraction/extraction-grammar';

const corpus='.cache/multitask-training-v1/test.jsonl';
const manifestPath='.cache/multitask-training-v1/manifest.json';
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
const body=await readFile(corpus,'utf8');
const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
assert.equal(hash(body),manifest.splits.find((s:{split:string})=>s.split==='test').sha256);
const prompts={extraction:extractionPrompt,mapping:tableMappingPrompt,category:tableCategoryPrompt};
for(const [task,prompt] of Object.entries(prompts))assert.equal(hash(prompt),manifest.prompts[task]);
const cases=body.trim().split('\n').map((line,index)=>{
 const {messages}=JSON.parse(line);
 assert.deepEqual(messages.map((m:{role:string})=>m.role),['system','user','assistant']);
 const task=Object.entries(prompts).find(([,prompt])=>prompt===messages[0].content)?.[0] as keyof typeof prompts|undefined;
 assert(task);
 const input=String(messages[1].content),expected=JSON.parse(messages[2].content);
 if(task==='extraction')parseExtraction(messages[2].content);
 else if(task==='mapping')tableMappingSchema.parse(expected);
 else tableCategorySchema.parse(expected);
 return {id:index+1,task,bucket:task==='extraction'&&input.includes('\t')?'table':task,input,expected};
});
assert.equal(new Set(cases.map(c=>c.input)).size,cases.length);
const counts=Object.fromEntries(['extraction','mapping','category','table'].map(task=>[task,cases.filter(c=>c.bucket===task).length]));
assert.deepEqual(counts,{extraction:240,mapping:120,category:60,table:48});
if(process.argv.includes('--validate-fixtures')){
 console.log(JSON.stringify({count:cases.length,counts,sha256:hash(body),scope:'Data validation only; no inference'}));
}else{
 const reportPath=process.env.SPEELY_EVAL_REPORT;
 assert(reportPath&&process.env.SPEELY_EVAL_MODEL,'Explicit report and model required');
 const modelPath=resolve(process.env.SPEELY_EVAL_MODEL);
 const files=[modelPath,corpus,manifestPath,'experiments/training/eval-multitask-training.ts','domain/extraction/extraction-grammar.ts','domain/extraction/extraction.ts','domain/extraction/extraction-year.ts','domain/extraction/table-mapping.ts','domain/extraction/table-category.ts','domain/contracts.ts','package-lock.json'];
 const fingerprints=async()=>Object.fromEntries(await Promise.all(files.map(async path=>{const h=createHash('sha256');for await(const b of createReadStream(path))h.update(b);return [path,h.digest('hex')];})));
 const results:Record<string,unknown>[]=[];
 let report:Record<string,unknown>={status:'running',startedAt:new Date().toISOString(),modelPath,corpus,expectedTotal:cases.length,counts,results,scope:'468 synthetic test-split examples including retained v4 cases; current app user messages including /no_think, desktop Qwen thoughts discouraged plus grammar. Not WASM, native, physical phone or real issuer accuracy.',settings:{contextSize:4096,temperature:0,thoughtTokens:0,extractionMaxTokens,mappingMaxTokens:150,categoryMaxTokens:40}};
 await writeFile(reportPath,JSON.stringify(report)+'\n',{flag:'wx'});
 const publish=async()=>{await writeFile(reportPath+'.tmp',JSON.stringify(report,null,2)+'\n');await rename(reportPath+'.tmp',reportPath);};
 const cleanup:Array<()=>Promise<void>>=[];
 try{
  const before=await fingerprints();report.hashes=before;await publish();
  const llama=await getLlama();cleanup.unshift(()=>llama.dispose());
  const full=await llama.createGrammar({grammar:compactGbnf((await llama.createGrammarForJsonSchema(extractionGrammarSchema)).grammar)});
  const noYear=await llama.createGrammar({grammar:compactGbnf((await llama.createGrammarForJsonSchema(withoutDateSchema(extractionGrammarSchema))).grammar)});
  const mapping=await llama.createGrammar({grammar:tableMappingGrammar}),category=await llama.createGrammar({grammar:tableCategoryGrammar});
  const model=await llama.loadModel({modelPath});cleanup.unshift(()=>model.dispose());
  const context=await model.createContext({contextSize:4096,sequences:1});cleanup.unshift(()=>context.dispose());
  for(const test of cases){
   const started=Date.now();let output='';
   const session=new LlamaChatSession({contextSequence:context.getSequence(),systemPrompt:prompts[test.task],chatWrapper:new QwenChatWrapper({thoughts:'discourage'})});
   try{
    output=await session.prompt(test.input,{grammar:test.task==='mapping'?mapping:test.task==='category'?category:hasYearPrefix(test.input)?full:noYear,temperature:0,maxTokens:test.task==='mapping'?150:test.task==='category'?40:extractionMaxTokens,budgets:{thoughtTokens:0},signal:AbortSignal.timeout(180000)});
    let correct=false;const mismatch:string[]=[];
    if(test.task==='extraction'){
     const actual=parseExtraction(output).transactions,expected=parseExtraction(JSON.stringify(test.expected)).transactions;
     if(actual.length!==expected.length)mismatch.push('count');
     for(const [index,row] of expected.entries())for(const field of ['issuer','merchant','amount','currency','date','time','kind','installments','category'] as const)if(actual[index]?.[field]!==row[field])mismatch.push(`${index}:${field}`);
     actual.forEach((row,index)=>mismatch.push(...validateEvidence(row,test.input).filter(issue=>!(issue==='date:missing'&&expected[index]?.date===null)).map(issue=>`${index}:evidence:${issue}`)));
     correct=mismatch.length===0;
    }else{
     const actual=(test.task==='mapping'?tableMappingSchema:tableCategorySchema).parse(JSON.parse(output));
     if(test.task==='mapping'){
      const headers:string[]=[];
      for(const line of test.input.split('\n')){const match=/^(\d+): (.*)$/.exec(line);if(match)headers[Number(match[1])-1]=match[2];}
      validateTableMapping(actual,headers);
     }
     for(const [key,value] of Object.entries(test.expected))if(actual[key as keyof typeof actual]!==value)mismatch.push(key);
     correct=!mismatch.length;
    }
    results.push({id:test.id,bucket:test.bucket,correct,output,mismatch,elapsedMs:Date.now()-started});
   }catch(error){results.push({id:test.id,bucket:test.bucket,correct:false,output,error:String(error),elapsedMs:Date.now()-started});}
   finally{session.dispose({disposeSequence:true});}
   await publish();console.log(test.id,test.bucket,results.at(-1)?.correct?'PASS':'FAIL');
  }
  while(cleanup.length)await cleanup.shift()!();
  const after=await fingerprints(),changed=files.filter(path=>before[path]!==after[path]);
  const metrics=Object.fromEntries((Object.keys(counts) as (keyof typeof counts)[]).map(bucket=>[bucket,{passed:results.filter(r=>r.bucket===bucket&&r.correct).length,total:counts[bucket]}]));
  const passed=results.filter(r=>r.correct).length;
  report={...report,status:'completed',finishedAt:new Date().toISOString(),metrics,passed,total:results.length,changed,successful:passed===cases.length&&!changed.length};await publish();
  if(!report.successful)process.exitCode=1;
 }catch(error){report={...report,status:'failed',error:String(error)};await publish();process.exitCode=1;}
 finally{while(cleanup.length)await cleanup.shift()!();}
}

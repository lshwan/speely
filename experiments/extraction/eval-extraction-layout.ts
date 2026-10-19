// Bounded development diagnostic, not a production input transform or issuer qualification.
import {getLlama,LlamaChatSession,QwenChatWrapper} from 'node-llama-cpp';
import {readFile,writeFile,rename,mkdir} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {extractionPrompt,extractionUserMessage,extractionMaxTokens,parseExtraction,validateEvidence} from '../../shared/extraction/extraction';
import {hasYearPrefix} from '../../shared/extraction/extraction-year';
import {extractionGrammarSchema,compactGbnf,withoutDateSchema} from '../../shared/extraction/extraction-grammar';
const modelPath=resolve('.models/extraction-lora-v4-1200-retry-q8.gguf');
const corpus='.cache/extraction-training-v4/valid.jsonl',output='reports/extraction-layout-diagnostic.json';
const files=[modelPath,corpus,'experiments/extraction/eval-extraction-layout.ts','shared/extraction/extraction-grammar.ts','shared/extraction/extraction.ts','shared/extraction/extraction-year.ts','shared/contracts.ts','package-lock.json'];
async function digest(file:string){const h=createHash('sha256');for await(const chunk of createReadStream(file))h.update(chunk);return h.digest('hex');}
const fingerprints=async()=>Object.fromEntries(await Promise.all(files.map(async file=>[file,await digest(file)])));
const fields=['issuer','merchant','amount','currency','date','time','kind','installments','category'] as const;
const rows=(await readFile(corpus,'utf8')).trim().split('\n').map((line,index)=>{
 const entry=JSON.parse(line),input=String(entry.messages[1].content);assert.ok(input.endsWith('\n/no_think'));
 return {id:index+1,raw:input.slice(0,-10),expected:parseExtraction(entry.messages[2].content).transactions};
});
assert.equal(rows.length,240);
const buckets=new Map<string,number>();let negatives=0;
const selected=rows.flatMap(row=>{
 let bucket:string;
 if(!row.expected.length){if(negatives>=8)return [];bucket=`negative-family-${negatives++}`;}
 else{
  const t=row.expected[0];assert.equal(row.expected.length,1);
  // Identify only the generator's known layouts from its answer fields; never used by the app.
  bucket=row.raw.startsWith('카드: ')?'labelled':row.raw.startsWith(t.merchant+' ')?'merchant-first':row.raw.startsWith(t.issuer+'\n')?'issuer-line':row.raw.startsWith(t.issuer+' '+t.evidence.kind+'\n')?'approval-line':row.raw.includes('\n')?'three-lines':'single-line';
  if((buckets.get(bucket)??0)>=2)return [];
 }
 buckets.set(bucket,(buckets.get(bucket)??0)+1);return [{...row,bucket}];
});
assert.equal(selected.length,20);assert.equal(buckets.size,14);
const before=await fingerprints(),results:unknown[]=[];
let report:Record<string,unknown>={status:'running',startedAt:new Date().toISOString(),hashes:before,selection:selected.map(({id,bucket})=>({id,bucket})),generation:{temperature:0,maxTokens:extractionMaxTokens,contextSize:4096,thoughtTokens:0,discourageThoughts:true},scope:'First two positive examples per six known v4 validation layouts plus first eight rotating negative families. Paired raw versus newline-to-space diagnostic, same trained model. Development only, not held-out quality or production authorization.'};
await mkdir('reports',{recursive:true});
async function publish(){await writeFile(output+'.tmp',JSON.stringify({...report,results},null,2)+'\n');await rename(output+'.tmp',output);}
await publish();const cleanup:Array<()=>Promise<void>>=[];
try{
 const llama=await getLlama();cleanup.unshift(()=>llama.dispose());
 const grammar=await llama.createGrammar({grammar:compactGbnf((await llama.createGrammarForJsonSchema(extractionGrammarSchema)).grammar)});
 const noYear=await llama.createGrammar({grammar:compactGbnf((await llama.createGrammarForJsonSchema(withoutDateSchema(extractionGrammarSchema))).grammar)});
 const model=await llama.loadModel({modelPath});cleanup.unshift(()=>model.dispose());
 const context=await model.createContext({contextSize:4096,sequences:1});cleanup.unshift(()=>context.dispose());
 for(const row of selected){
  for(const variant of ['raw','single-line'] as const){
   const input=variant==='raw'?row.raw:row.raw.replace(/\r?\n/g,' ');
   const session=new LlamaChatSession({contextSequence:context.getSequence(),systemPrompt:extractionPrompt,chatWrapper:new QwenChatWrapper({thoughts:'discourage'})});
   try{
    const text=await session.prompt(extractionUserMessage(input),{temperature:0,maxTokens:extractionMaxTokens,grammar:hasYearPrefix(row.raw)?grammar:noYear,budgets:{thoughtTokens:0},signal:AbortSignal.timeout(120000)});
    const output=parseExtraction(text),actual=output.transactions;
    const mismatch=row.expected.flatMap((expected,index)=>fields.filter(field=>actual[index]?.[field]!==expected[field]).map(field=>`${index}:${field}`));
    const evidenceIssues=actual.flatMap((t,index)=>validateEvidence(t,row.raw).filter(issue=>!(issue==='date:missing'&&row.expected[index]?.date===null)));
    results.push({id:row.id,bucket:row.bucket,variant,inputSha256:createHash('sha256').update(extractionUserMessage(input)).digest('hex'),negative:!row.expected.length,output,mismatch,evidenceIssues,correct:actual.length===row.expected.length&&!mismatch.length&&!evidenceIssues.length});
   }catch(error){results.push({id:row.id,bucket:row.bucket,variant,error:String(error),correct:false});}
   finally{session.dispose({disposeSequence:true});}
   await publish();console.log(row.id,variant);
  }
 }
 while(cleanup.length)await cleanup.shift()!();
 const after=await fingerprints(),changed=files.filter(file=>before[file]!==after[file]);
 report={...report,status:'completed',finishedAt:new Date().toISOString(),changed};await publish();
 if(changed.length)throw Error('Diagnostic inputs changed');
}catch(error){report={...report,status:'failed',error:String(error)};await publish();process.exitCode=1;}
finally{while(cleanup.length)await cleanup.shift()!();}

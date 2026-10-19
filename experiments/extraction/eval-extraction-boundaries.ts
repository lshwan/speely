// Paired semantic-boundary diagnostic through the app's existing text framing.
import {getLlama,LlamaChatSession,QwenChatWrapper} from 'node-llama-cpp';
import {readFile,writeFile,rename,mkdir} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {extractionPrompt,extractionUserMessage,extractionMaxTokens,parseExtraction,validateEvidence} from '../../domain/extraction/extraction';
import {extractionInputs} from '../../domain/extraction/extraction-batch';
import {hasYearPrefix} from '../../domain/extraction/extraction-year';
import {extractionGrammarSchema,compactGbnf,withoutDateSchema} from '../../domain/extraction/extraction-grammar';
import {extractionBoundaryCases} from './extraction-boundary-cases';
const modelPath=resolve('.models/extraction-lora-v4-1200-retry-q8.gguf'),destination='reports/extraction-boundary-diagnostic.json';
const files=[modelPath,'experiments/extraction/eval-extraction-boundaries.ts','experiments/extraction/extraction-boundary-cases.ts','domain/extraction/extraction-grammar.ts','domain/extraction/extraction.ts','domain/extraction/extraction-batch.ts','domain/extraction/csv-framing.ts','domain/extraction/extraction-year.ts','domain/contracts.ts','package-lock.json'];
const digest=(text:string)=>createHash('sha256').update(text).digest('hex');
const fingerprints=async()=>Object.fromEntries(await Promise.all(files.map(async file=>{const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);return [file,hash.digest('hex')];})));
const before=await fingerprints(),results:unknown[]=[],cleanup:Array<()=>Promise<void>>=[];
let report:Record<string,unknown>={status:'running',startedAt:new Date().toISOString(),hashes:before,generation:{temperature:0,maxTokens:extractionMaxTokens,contextSize:4096,thoughtTokens:0,discourageThoughts:true},scope:'Eight predeclared synthetic boundary probes, original app framing followed by optional per-part newline replacement. Actual desktop model; not app adoption, mobile, issuer qualification or independent holdout.'};
await mkdir('reports',{recursive:true});
async function publish(){await writeFile(destination+'.tmp',JSON.stringify({...report,results},null,2)+'\n');await rename(destination+'.tmp',destination);}
await publish();
try{
 const llama=await getLlama();cleanup.unshift(()=>llama.dispose());
 const grammar=await llama.createGrammar({grammar:compactGbnf((await llama.createGrammarForJsonSchema(extractionGrammarSchema)).grammar)}),noYear=await llama.createGrammar({grammar:compactGbnf((await llama.createGrammarForJsonSchema(withoutDateSchema(extractionGrammarSchema))).grammar)});
 const model=await llama.loadModel({modelPath});cleanup.unshift(()=>model.dispose());
 const context=await model.createContext({contextSize:4096,sequences:1});cleanup.unshift(()=>context.dispose());
 for(const row of extractionBoundaryCases){
  for(const variant of ['raw','single-line'] as const){
   const parts=extractionInputs(row.raw),outputs:ReturnType<typeof parseExtraction>[]=[],inputs:string[]=[];
   let error:string|undefined;
   for(const part of parts){
    const input=extractionUserMessage(variant==='raw'?part:part.replace(/\r?\n/g,' '));inputs.push(digest(input));
    const session=new LlamaChatSession({contextSequence:context.getSequence(),systemPrompt:extractionPrompt,chatWrapper:new QwenChatWrapper({thoughts:'discourage'})});
    try{
     const text=await session.prompt(input,{temperature:0,maxTokens:extractionMaxTokens,grammar:hasYearPrefix(part)?grammar:noYear,budgets:{thoughtTokens:0},signal:AbortSignal.timeout(120000)});
     const parsed=parseExtraction(text);outputs.push(parsed);
     if(!parsed.transactions.length)throw Error('Empty extraction section; app would reject the entire import');
    }catch(e){error=String(e);break;}finally{session.dispose({disposeSequence:true});}
   }
   const actual=outputs.flatMap(output=>output.transactions);
   const mismatch=row.expected.flatMap((expected,index)=>Object.entries(expected).filter(([field,value])=>actual[index]?.[field as keyof typeof expected]!==value).map(([field])=>`${index}:${field}`));
   const evidenceIssues=outputs.flatMap((output,index)=>output.transactions.flatMap(t=>validateEvidence(t,parts[index])));
   results.push({id:row.id,variant,inputSha256:inputs,sectionCount:parts.length,outputs,error,mismatch,evidenceIssues,correct:!error&&actual.length===row.expected.length&&!mismatch.length&&!evidenceIssues.length});
   await publish();console.log(row.id,variant,error?'ERROR':'completed');
  }
 }
 while(cleanup.length)await cleanup.shift()!();
 const after=await fingerprints(),changed=files.filter(file=>before[file]!==after[file]);report={...report,status:'completed',finishedAt:new Date().toISOString(),changed};await publish();
 if(changed.length)throw Error('Diagnostic inputs changed');
}catch(error){report={...report,status:'failed',error:String(error)};await publish();process.exitCode=1;}
finally{while(cleanup.length)await cleanup.shift()!();}

// Desktop GGUF diagnostic with app prompts/grammars. Not native/WASM qualification.
import {getLlama,LlamaChatSession,QwenChatWrapper} from 'node-llama-cpp';
import {writeFile,rename,mkdir} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {tableMappingPrompt,tableMappingGrammar,tableMappingSchema,validateTableMapping} from '../../domain/extraction/table-mapping';
import {tableCategoryPrompt,tableCategoryGrammar,tableCategorySchema} from '../../domain/extraction/table-category';
import {extractionUserMessage} from '../../domain/extraction/extraction';
import {auxiliaryMappings,auxiliaryCategories} from '../corpus/local-auxiliary';
const probes=[
 ...auxiliaryMappings.map(p=>({...p,task:'mapping' as const,input:p.headers.map((label,index)=>label?`${index+1}: ${label.replace(/\s+/g,' ')}`:'').filter(Boolean).join('\n')})),
 ...auxiliaryCategories.map(p=>({...p,task:'category' as const,input:JSON.stringify({merchant:p.merchant})})),
];
assert.equal(new Set(probes.map(p=>p.id)).size,probes.length);
for(const p of auxiliaryMappings){tableMappingSchema.parse(p.expected);validateTableMapping(p.expected,p.headers);}
for(const p of auxiliaryCategories)tableCategorySchema.parse(p.expected);
if(process.argv.includes('--validate-fixtures')){
 console.log(`Validated ${auxiliaryMappings.length} mappings and ${auxiliaryCategories.length} categories; no inference performed.`);
}else{
 const reportPath=process.env.SPEELY_EVAL_REPORT;
 const modelReference=process.env.SPEELY_EVAL_MODEL;
 if(!reportPath||!modelReference)throw Error('Explicit SPEELY_EVAL_REPORT and local SPEELY_EVAL_MODEL required');
 const modelPath=resolve(modelReference);
 const files=[modelPath,'experiments/extraction/eval-local-auxiliary.ts','experiments/corpus/local-auxiliary.ts','domain/extraction/table-mapping.ts','domain/extraction/table-category.ts','domain/extraction/extraction.ts','domain/contracts.ts','app/model/local-model.ts','package-lock.json'];
 const digest=async(path:string)=>{const h=createHash('sha256');for await(const b of createReadStream(path))h.update(b);return h.digest('hex');};
 const fingerprints=async()=>Object.fromEntries(await Promise.all(files.map(async f=>[f,await digest(f)])));
 const results:Record<string,unknown>[]=[];
 let report:Record<string,unknown>={status:'running',startedAt:new Date().toISOString(),modelPath,results,scope:'22 synthetic app auxiliary-task probes using desktop node-llama-cpp with Qwen thoughts discouraged. App prompt/grammar/token caps; not native or WASM runtime, real issuer, training accuracy or independent production qualification.',settings:{temperature:0,contextSize:4096,mappingMaxTokens:150,categoryMaxTokens:40,thoughtTokens:0}};
 await mkdir('reports',{recursive:true});
 // Preserve earlier evidence instead of silently replacing it.
 await writeFile(reportPath,JSON.stringify(report)+'\n',{flag:'wx'});
 const publish=async()=>{const temp=reportPath+'.tmp';await writeFile(temp,JSON.stringify(report,null,2)+'\n');await rename(temp,reportPath);};
 const cleanup:Array<()=>Promise<void>>=[];
 try{
  const before=await fingerprints();report={...report,hashes:before};await publish();
  const llama=await getLlama();cleanup.unshift(()=>llama.dispose());
  const grammars={mapping:await llama.createGrammar({grammar:tableMappingGrammar}),category:await llama.createGrammar({grammar:tableCategoryGrammar})};
  const model=await llama.loadModel({modelPath});cleanup.unshift(()=>model.dispose());
  const context=await model.createContext({contextSize:4096,sequences:1});cleanup.unshift(()=>context.dispose());
  for(const p of probes){
   const prompt=p.task==='mapping'?tableMappingPrompt:tableCategoryPrompt;
   const session=new LlamaChatSession({contextSequence:context.getSequence(),systemPrompt:prompt,chatWrapper:new QwenChatWrapper({thoughts:'discourage'})});
   const started=Date.now();
   try{
    const output=await session.prompt(extractionUserMessage(p.input),{grammar:grammars[p.task],temperature:0,maxTokens:p.task==='mapping'?150:40,budgets:{thoughtTokens:0},signal:AbortSignal.timeout(180000)});
    const actual=(p.task==='mapping'?tableMappingSchema:tableCategorySchema).parse(JSON.parse(output));
    if(p.task==='mapping')validateTableMapping(actual,p.headers);
    const correct=Object.entries(p.expected).every(([key,value])=>actual[key as keyof typeof actual]===value);
    results.push({id:p.id,task:p.task,correct,actual,expected:p.expected,elapsedMs:Date.now()-started});
   }catch(error){results.push({id:p.id,task:p.task,correct:false,error:String(error),elapsedMs:Date.now()-started});}
   finally{session.dispose({disposeSequence:true});}
   await publish();console.log(p.id,results.at(-1)?.correct?'PASS':'FAIL');
  }
  while(cleanup.length)await cleanup.shift()!();
  const after=await fingerprints(),changed=files.filter(f=>before[f]!==after[f]);
  const passed=results.filter(r=>r.correct).length;
  report={...report,status:'completed',finishedAt:new Date().toISOString(),passed,total:results.length,changed,successful:passed===probes.length&&!changed.length};await publish();
  if(!report.successful)process.exitCode=1;
 }catch(error){report={...report,status:'failed',error:String(error)};await publish();process.exitCode=1;}
 finally{while(cleanup.length)await cleanup.shift()!();}
}

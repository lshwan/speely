// Experimental two-pass local inference. Not wired into the application.
import {getLlama,LlamaChatSession} from 'node-llama-cpp';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {adaptNullableSchema,compactGbnf} from '../../domain/extraction/extraction-grammar';
import type {GbnfJsonSchema} from 'node-llama-cpp';
import {extractionInputs} from '../../domain/extraction/extraction-batch';
import {extractionPrompt,extractionMaxTokens,extractionUserMessage,parseExtraction,prepareExtractionReview} from '../../domain/extraction/extraction';
import {grammar as gbnf} from '../../domain/generated/extraction-grammar.json';
import {tableRaw,tableExpected} from '../corpus/extraction-table';
import {tableSafetyCases} from '../corpus/extraction-table-safety';
const mappingMode='lossless-json-cells';
const activeMappingPrompt='No semantic mapping: preserve every original header and value as ordered JSON cells';
const suite='combined';
const probes=[...extractionInputs(tableRaw).map((raw,i)=>({id:`development-${i+1}`,raw,expected:{count:1,fields:tableExpected[i],allowedIssues:[] as string[]}})),...tableSafetyCases];
const modelPath=process.env.SPEELY_EVAL_MODEL??'.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf';
const llama=await getLlama();const model=await llama.loadModel({modelPath});
const context=await model.createContext({contextSize:4096,sequences:1});
const grammar=await llama.createGrammar({grammar:gbnf});
// Reuse one sequence; reclaiming disposed slots is asynchronous.
const sequence=context.getSequence();
const results=[];
const cache=new Map<string,Record<string,number|string|null>>();
try{
  for(const probe of probes){
    const started=Date.now();let output='';let mappingOutput='';let modelInput='';let mapping:Record<string,number|string|null>|undefined;
    try{
      const [header,row]=probe.raw.split(/\r?\n/);const labels=header.split('\t');const values=row.split('\t');
      if(labels.length!==values.length)throw new Error('Mismatched table row');
      // Structural framing only: preserve all columns, order, and original values.
      // An array also preserves duplicate labels; no issuer-specific interpretation.
      modelInput=JSON.stringify({cells:labels.map((header,index)=>({header,value:values[index]}))});
      const session=new LlamaChatSession({contextSequence:sequence,systemPrompt:extractionPrompt});
      try{output=await session.prompt(extractionUserMessage(modelInput),{grammar,temperature:0,maxTokens:extractionMaxTokens,budgets:{thoughtTokens:0},signal:AbortSignal.timeout(120000)});}
      finally{session.dispose();await sequence.clearHistory();}
      const parsed=parseExtraction(output).transactions;
      const reviewed=parsed.map(row=>prepareExtractionReview(row,probe.raw));
      const correct=parsed.length===probe.expected.count&&parsed.every(row=>Object.entries(probe.expected.fields??{}).every(([key,value])=>row[key as keyof typeof row]===value))&&reviewed.every(row=>row.issues.every(issue=>probe.expected.allowedIssues?.includes(issue)));
      results.push({id:probe.id,correct,elapsedMs:Date.now()-started,mapping,mappingOutput,modelInput,output,reviewed});
      console.log(probe.id,correct?'PASS':'FAIL',mapping,reviewed.map(row=>({amount:row.amount,kind:row.kind,issues:row.issues})));
    }catch(error){results.push({id:probe.id,correct:false,elapsedMs:Date.now()-started,mapping,mappingOutput,modelInput,output,error:String(error)});console.log(probe.id,'FAIL',String(error));}
  }
}finally{await context.dispose();await model.dispose();await llama.dispose();}
const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const report={createdAt:new Date().toISOString(),suite,mappingMode,provenance:'Experimental lossless ordered JSON cells framing, all original labels/values retained, then existing extraction; frozen synthetic development plus safety; not applied to app or device qualification',modelPath,modelSha256:hash(await readFile(modelPath)),mappingPromptSha256:hash(activeMappingPrompt),sourceSha256:hash(await readFile('experiments/extraction/eval-table-json-cells.ts')),extractionPromptSha256:hash(extractionPrompt),fixturesSha256:hash(JSON.stringify(probes)),passed:results.filter(row=>row.correct).length,total:results.length,results};
await writeFile(process.env.SPEELY_EVAL_REPORT??'reports/table-json-cells-eval.json',JSON.stringify(report,null,2)+'\n');
console.log('Table mapping',report.passed,'/',report.total);
if(report.passed!==report.total)process.exitCode=1;

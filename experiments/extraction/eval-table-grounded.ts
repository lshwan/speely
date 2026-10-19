// Experimental only: dynamically constrain source strings to exact table cells.
import {getLlama,LlamaChatSession} from 'node-llama-cpp';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {extractionPrompt,extractionMaxTokens,extractionUserMessage,parseExtraction,prepareExtractionReview} from '../../shared/extraction/extraction';
import {z} from 'zod';
import type {GbnfJsonSchema} from 'node-llama-cpp';
import {extractedTransactionSchema} from '../../shared/contracts';
import {adaptNullableSchema,compactGbnf} from '../../shared/extraction/extraction-grammar';
import {extractionInputs} from '../../shared/extraction/extraction-batch';
import {tableRaw,tableExpected} from '../corpus/extraction-table';
import {tableSafetyCases} from '../corpus/extraction-table-safety';
const format=process.env.SPEELY_TABLE_FORMAT??'original';
if(!['original','json-pairs','json-long-first'].includes(format))throw new Error('Unknown experimental input format');
const prompt=process.env.SPEELY_EVAL_PROMPT?await readFile(process.env.SPEELY_EVAL_PROMPT,'utf8'):extractionPrompt;
const modelPath=process.env.SPEELY_EVAL_MODEL??'.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf';
const llama=await getLlama();
const model=await llama.loadModel({modelPath});
const context=await model.createContext({contextSize:4096,sequences:1});
const probes=process.env.SPEELY_EVAL_SUITE==='safety'?tableSafetyCases:extractionInputs(tableRaw).map((raw,i)=>({id:`long-notes-${i+1}`,raw,expected:{count:1,fields:tableExpected[i],allowedIssues:[] as string[]}}));
const results=[];
try{
  for(const probe of probes){
    const lines=probe.raw.trimEnd().split(/\r?\n/);
    const cells=[...new Set(lines.slice(1).flatMap(line=>line.split('\t')).filter(Boolean))];
    if(!cells.length)throw new Error('Expected synthetic table cells');
    // All cells remain candidates. No issuer-specific parser or semantic mapping.
    const grounded=z.enum(cells as [string,...string[]]).nullable();
    const schema=z.object({transactions:z.array(extractedTransactionSchema.extend({issuer:grounded,merchant:grounded,evidence:z.object({issuer:grounded,merchant:grounded,amount:grounded,date:grounded,time:grounded,kind:grounded}).strict()})).max(100)}).strict();
    const generated=await llama.createGrammarForJsonSchema(adaptNullableSchema(z.toJSONSchema(schema)) as Extract<GbnfJsonSchema,{type:'object'}>);
    const grammar=await llama.createGrammar({grammar:compactGbnf(generated.grammar)});
    const session=new LlamaChatSession({contextSequence:context.getSequence(),systemPrompt:prompt});
    const started=Date.now();let output='';let modelInput='';
    try{
      const pairs=lines[0].split('\t').map((column,i)=>({column,value:lines[1].split('\t')[i]}));
      if(format==='json-long-first')pairs.sort((a,b)=>b.value.length-a.value.length);
      modelInput=format==='original'?probe.raw:JSON.stringify(pairs);
      output=await session.prompt(extractionUserMessage(modelInput),{grammar,temperature:0,maxTokens:extractionMaxTokens,budgets:{thoughtTokens:0},signal:AbortSignal.timeout(120000)});
      const parsed=parseExtraction(output).transactions;
      const reviewed=parsed.map(row=>prepareExtractionReview(row,probe.raw));
      // Check raw predictions as well as review: clearing a hallucinated year
      // must not turn a model error into a passed extraction evaluation.
      const correct=parsed.length===probe.expected.count&&parsed.every(row=>Object.entries(probe.expected.fields??{}).every(([key,value])=>row[key as keyof typeof row]===value))&&reviewed.every(row=>row.issues.every(issue=>probe.expected.allowedIssues?.includes(issue)));
      results.push({id:probe.id,correct,elapsedMs:Date.now()-started,modelInput,output,reviewed});
      console.log(probe.id,correct?'PASS':'FAIL');
    }catch(error){results.push({id:probe.id,correct:false,elapsedMs:Date.now()-started,modelInput,output,error:String(error)});console.log(probe.id,'FAIL',String(error));}
    finally{session.dispose({disposeSequence:true});}
  }
}finally{await context.dispose();await model.dispose();await llama.dispose();}
const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const report={format,sourceSha256:hash(await readFile('experiments/extraction/eval-table-grounded.ts')),createdAt:new Date().toISOString(),provenance:'Experimental actual desktop GGUF with row-cell constrained strings; not applied to app or issuer qualification',modelPath,modelSha256:hash(await readFile(modelPath)),promptSha256:hash(prompt),fixtureSha256:hash(JSON.stringify(probes)),passed:results.filter(row=>row.correct).length,total:results.length,results};
await writeFile(process.env.SPEELY_EVAL_REPORT??'reports/table-grounded-development.json',JSON.stringify(report,null,2)+'\n');
console.log('Grounded table',report.passed,'/',report.total);
if(report.passed!==report.total)process.exitCode=1;

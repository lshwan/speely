import {getLlama,LlamaChatSession} from 'node-llama-cpp';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {extractionPrompt,extractionMaxTokens,extractionUserMessage,parseExtraction,prepareExtractionReview} from '../../domain/extraction/extraction';
import {grammar as gbnf} from '../../domain/generated/extraction-grammar.json';
import {tableSafetyCases} from '../corpus/extraction-table-safety';
const prompt=process.env.SPEELY_EVAL_PROMPT?await readFile(process.env.SPEELY_EVAL_PROMPT,'utf8'):extractionPrompt;
const modelPath=process.env.SPEELY_EVAL_MODEL??'.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf';
const llama=await getLlama();
const model=await llama.loadModel({modelPath});
const context=await model.createContext({contextSize:4096,sequences:1});
const grammar=await llama.createGrammar({grammar:gbnf});
const sequence=context.getSequence();
const results=[];
try{
  for(const probe of tableSafetyCases){
    const session=new LlamaChatSession({contextSequence:sequence,systemPrompt:prompt});
    const started=Date.now();let output='';
    try{
      output=await session.prompt(extractionUserMessage(probe.raw),{grammar,temperature:0,maxTokens:extractionMaxTokens,budgets:{thoughtTokens:0},signal:AbortSignal.timeout(120000)});
      const parsed=parseExtraction(output).transactions;
      const reviewed=parsed.map(row=>prepareExtractionReview(row,probe.raw));
      // Check raw predictions as well as review: clearing a hallucinated year
      // must not turn a model error into a passed extraction evaluation.
      const correct=parsed.length===probe.expected.count&&parsed.every(row=>Object.entries(probe.expected.fields??{}).every(([key,value])=>row[key as keyof typeof row]===value))&&reviewed.every(row=>row.issues.every(issue=>probe.expected.allowedIssues?.includes(issue)));
      results.push({id:probe.id,correct,elapsedMs:Date.now()-started,output,reviewed});
      console.log(probe.id,correct?'PASS':'FAIL');
    }catch(error){results.push({id:probe.id,correct:false,elapsedMs:Date.now()-started,output,error:String(error)});console.log(probe.id,'FAIL',String(error));}
    finally{session.dispose();await sequence.clearHistory();}
  }
}finally{await context.dispose();await model.dispose();await llama.dispose();}
const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const report={createdAt:new Date().toISOString(),provenance:'Actual desktop GGUF inference on synthetic table safety probes; not physical device or issuer qualification',modelPath,modelSha256:hash(await readFile(modelPath)),promptSha256:hash(prompt),fixtureSha256:hash(JSON.stringify(tableSafetyCases)),passed:results.filter(row=>row.correct).length,total:results.length,results};
await writeFile(process.env.SPEELY_EVAL_REPORT??'reports/table-safety-eval.json',JSON.stringify(report,null,2)+'\n');
console.log('Table safety',report.passed,'/',report.total);
if(report.passed!==report.total)process.exitCode=1;

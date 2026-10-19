import {getLlama,LlamaChatSession} from 'node-llama-cpp';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {extractionInputs,extractSections} from '../../domain/extraction/extraction-batch';
import {extractionPrompt,extractionMaxTokens,extractionUserMessage,parseExtraction,prepareExtractionReview} from '../../domain/extraction/extraction';
import {grammar as gbnf} from '../../domain/generated/extraction-grammar.json';
import {tableRaw,tableExpected} from '../corpus/extraction-table';

const modelPath=process.env.SPEELY_EVAL_MODEL??'.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf';
const prompt=process.env.SPEELY_EVAL_PROMPT?await readFile(process.env.SPEELY_EVAL_PROMPT,'utf8'):extractionPrompt;
const llama=await getLlama();
const model=await llama.loadModel({modelPath});
const context=await model.createContext({contextSize:4096,sequences:1});
const grammar=await llama.createGrammar({grammar:gbnf});
const sequence=context.getSequence();
const outputs:unknown[]=[];
let passed=false,error:string|undefined;
try{
  if(tableRaw.length<=600)throw new Error('Fixture must cross original chunk boundary');
  const rows=await extractSections(tableRaw,async input=>{
    const session=new LlamaChatSession({contextSequence:sequence,systemPrompt:prompt});
    const started=Date.now();
    try{
      const lines=input.trimEnd().split('\n');
      const values=lines[1].split('\t');
      const modelInput=process.env.SPEELY_TABLE_FORMAT==='labels'?lines[0].split('\t').map((label,i)=>`${label}: ${values[i]}`).join('\n'):input;
      let firstOutputContext:string|undefined;
      const output=await session.prompt(extractionUserMessage(modelInput),{grammar,temperature:0,maxTokens:extractionMaxTokens,budgets:{thoughtTokens:0},signal:AbortSignal.timeout(120000),onToken:()=>{
        // Synthetic evaluation only: include the actual context at the first emitted output.
        firstOutputContext??=model.detokenize(sequence.contextTokens,true);
      }});
      const parsed=parseExtraction(output).transactions.map(row=>prepareExtractionReview(row,input));
      outputs.push({elapsedMs:Date.now()-started,format:process.env.SPEELY_TABLE_FORMAT??'original',chatWrapper:session.chatWrapper.wrapperName,firstOutputContext,output,parsed});
      console.log('Table row',outputs.length,parsed.map(row=>({merchant:row.merchant,amount:row.amount,issues:row.issues})));
      return parsed;
    }finally{session.dispose();await sequence.clearHistory();}
  });
  passed=rows.length===tableExpected.length&&rows.every((row,i)=>Object.entries(tableExpected[i]).every(([key,value])=>row[key as keyof typeof row]===value)&&row.issues.length===0);
}catch(e){error=String(e);}
finally{await context.dispose();await model.dispose();await llama.dispose();}
const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
await writeFile(process.env.SPEELY_EVAL_REPORT??'reports/table-model-eval.json',JSON.stringify({createdAt:new Date().toISOString(),provenance:'Actual desktop node-llama-cpp inference, synthetic TSV; not browser/native or issuer qualification',promptSha256:hash(prompt),format:process.env.SPEELY_TABLE_FORMAT??'original',modelPath,modelSha256:hash(await readFile(modelPath)),sourceSha256:hash(await readFile('domain/extraction/extraction-batch.ts')),fixtureSha256:hash(tableRaw),inputLength:tableRaw.length,parts:extractionInputs(tableRaw).length,expected:tableExpected,passed,error,outputs},null,2)+'\n');
console.log('Table evaluation',passed?'PASS':'FAIL');
if(!passed)process.exitCode=1;

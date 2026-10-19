import {getLlama,LlamaChatSession} from 'node-llama-cpp';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {extractionInputs} from '../../domain/extraction/extraction-batch';
import {extractionPrompt,extractionUserMessage,extractionMaxTokens,parseExtraction,prepareExtractionReview} from '../../domain/extraction/extraction';
import {grammar as gbnf} from '../../domain/generated/extraction-grammar.json';
const raw='카드사,가맹점,금액,날짜,시간,구분,할부,통화\r\n삼성카드,다정카페,"5,000원",2026-09-09,12:30,승인,일시불,KRW\r\n삼성카드,다정카페,"2,000원",2026-09-09,13:00,부분취소,일시불,KRW';
const expected=[{merchant:'다정카페',amount:5000,kind:'purchase',date:'2026-09-09',time:'12:30'},{merchant:'다정카페',amount:2000,kind:'refund',date:'2026-09-09',time:'13:00'}];
const modelPath='.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf';
const llama=await getLlama(),model=await llama.loadModel({modelPath}),context=await model.createContext({contextSize:4096,sequences:1}),sequence=context.getSequence();
const grammar=await llama.createGrammar({grammar:gbnf}),results=[];
try{
  for(const [index,input] of extractionInputs(raw).entries()){
    const session=new LlamaChatSession({contextSequence:sequence,systemPrompt:extractionPrompt}),started=Date.now();
    try{
      const output=await session.prompt(extractionUserMessage(input),{grammar,temperature:0,maxTokens:extractionMaxTokens,budgets:{thoughtTokens:0},signal:AbortSignal.timeout(120000)});
      const reviewed=parseExtraction(output).transactions.map(row=>prepareExtractionReview(row,input));
      const correct=reviewed.length===1&&reviewed[0].issues.length===0&&Object.entries(expected[index]).every(([key,value])=>reviewed[0][key as keyof typeof reviewed[0]]===value);
      results.push({index,input,output,reviewed,correct,elapsedMs:Date.now()-started});console.log('CSV record',index+1,correct?'PASS':'FAIL');
    }catch(error){results.push({index,input,error:String(error),correct:false});}
    finally{session.dispose();await sequence.clearHistory();}
  }
}finally{await context.dispose();await model.dispose();await llama.dispose();}
const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const report={createdAt:new Date().toISOString(),provenance:'Actual desktop GGUF inference on two synthetic CSV records; not browser/native or issuer qualification',modelPath,modelSha256:hash(await readFile(modelPath)),promptSha256:hash(extractionPrompt),fixtureSha256:hash(raw),passed:results.filter(r=>r.correct).length,total:expected.length,results};
await writeFile('reports/csv-model-eval.json',JSON.stringify(report,null,2)+'\n');if(report.passed!==report.total)process.exitCode=1;

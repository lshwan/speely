import {getLlama,LlamaChatSession,LlamaCompletion,LlamaText} from 'node-llama-cpp';
import {extractionPrompt} from '../../domain/extraction/extraction';
import {extractionGrammarSchema} from '../../domain/extraction/extraction-grammar';
import {extractionCases} from '../corpus/extraction';
import {writeFile} from 'node:fs/promises';
const llama=await getLlama();
const model=await llama.loadModel({modelPath:process.env.SPEELY_DIAG_MODEL??'.models/hf_Qwen_Qwen3-0.6B.Q8_0.gguf'});
const ctx=await model.createContext({contextSize:4096});
const grammar=await llama.createGrammarForJsonSchema(extractionGrammarSchema);
const raw=extractionCases[1].raw;
const result=[];
for(const mode of ['simple','chatml'] as const){
  const seq=ctx.getSequence(); const start=Date.now();
  const session=new LlamaChatSession({contextSequence:seq,systemPrompt:mode==='simple'?
    'Extract credit card transactions from the user text into a JSON object. Use Korean merchant/issuer names exactly. Return {"transactions":[{"issuer":string,"merchant":string,"amount":integer,"currency":"KRW","date":"YYYY-MM-DD","time":"HH:mm","kind":"purchase" or "refund","installments":1,"category":"식비","evidence":{"issuer":string,"merchant":string,"amount":string,"date":string,"time":string,"kind":string}}]}. Evidence must be copied exactly. Unknown fields are null. /no_think':extractionPrompt});
  let partial='';
  try{
    let output;
    if(mode==='chatml'){
      const completion=new LlamaCompletion({contextSequence:seq});
      const special=(s:string)=>LlamaText.fromJSON([{type:'specialTokensText',value:s}]);
      const prompt=LlamaText(special('<|im_start|>system\n'),extractionPrompt,special('<|im_end|>\n<|im_start|>user\n'),raw,special('<|im_end|>\n<|im_start|>assistant\n'),'<think>\n\n</think>\n\n');
      output=await completion.generateCompletion(prompt,{grammar,maxTokens:900,temperature:0,onTextChunk:chunk=>{partial+=chunk;},signal:AbortSignal.timeout(120000)});
      completion.dispose();
    }else output=await session.prompt(raw+'\n/no_think',{grammar,maxTokens:900,temperature:0,onTextChunk:chunk=>{partial+=chunk;},budgets:{thoughtTokens:0},signal:AbortSignal.timeout(120000)});
    result.push({mode,ms:Date.now()-start,output});console.log(mode,output);
  }catch(error){result.push({mode,error:String(error),partial});console.log(mode,String(error),partial);}
  finally{session.dispose({disposeSequence:true});}
}
await writeFile('reports/local-diagnostic.json',JSON.stringify(result,null,2));
await ctx.dispose();await model.dispose();await llama.dispose();

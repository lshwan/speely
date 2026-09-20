import {tableCategoryPrompt,tableCategoryGrammar,tableCategorySchema} from '../shared/table-category';
import {extractSections,extractionInputs} from '../shared/extraction-batch';
import { Capacitor } from '@capacitor/core';
import { extractionPrompt, extractionMaxTokens, extractionUserMessage, parseExtraction, prepareExtractionReview } from '../shared/extraction';
import type { Wllama } from '@wllama/wllama';
import {extractionOutputGrammar} from './extraction-output-grammar';
import {presentModelError} from '../shared/model-errors';
import {tableMappingPrompt,tableMappingGrammar,validateTableMapping} from '../shared/table-mapping';

let engine: Wllama | null = null;
let running = false;
let modelGeneration=0;
function checkGeneration(generation:number){if(generation!==modelGeneration)throw new Error('읽기가 취소됐어요.');}
export const tableCategoryDiagnostics={completed:false,uniqueMerchants:0,chunks:0};
export async function suggestMerchantCategories(merchants:string[],onProgress?:(message:string)=>void,signal?:AbortSignal){
 if(!merchants.length||merchants.length>100||merchants.some(m=>!m.trim()||m.length>120))throw new Error('분류할 가맹점을 확인해 주세요.');
 if(running)throw new Error('다른 내역을 읽고 있어요. 잠시 후 다시 시도하세요.');
 running=true;const generation=modelGeneration;Object.assign(tableCategoryDiagnostics,{completed:false,uniqueMerchants:0,chunks:0});
 const unique=[...new Set(merchants)],results=new Map<string,ReturnType<typeof tableCategorySchema.parse>>();
 try{
  signal?.throwIfAborted();
  let nativeOutputs:string[]|undefined;
  if(Capacitor.isNativePlatform()){
   const {completeNativeBatch}=await import('./native-model');checkGeneration(generation);signal?.throwIfAborted();
   nativeOutputs=await completeNativeBatch(unique.map(merchant=>JSON.stringify({merchant})),tableCategoryPrompt,tableCategoryGrammar,40,onProgress,signal);
  }else await ensureEngine(generation,onProgress);
  for(const [index,merchant] of unique.entries()){
   checkGeneration(generation);signal?.throwIfAborted();const progress=`이 기기에서 분류 제안 중 · ${index+1}/${unique.length}`;if(!nativeOutputs)onProgress?.(progress);checkGeneration(generation);
   const raw=JSON.stringify({merchant});let output='';
   if(nativeOutputs){
    output=nativeOutputs[index];
   }else{
    let truncated=false;
    await engine!.createChatCompletion({messages:[{role:'system',content:tableCategoryPrompt},{role:'user',content:extractionUserMessage(raw)}],max_tokens:40,temperature:0,grammar:tableCategoryGrammar,chat_template_kwargs:{enable_thinking:false},abortSignal:signal?AbortSignal.any([signal,AbortSignal.timeout(180000)]):AbortSignal.timeout(180000),stream:true,onData:chunk=>{if(generation!==modelGeneration)return;output+=chunk.choices[0]?.delta.content??'';tableCategoryDiagnostics.chunks++;if(chunk.choices[0]?.finish_reason==='length')truncated=true;}});
    if(truncated)throw new Error('분류 제안을 마치지 못했어요.');
   }
   checkGeneration(generation);signal?.throwIfAborted();results.set(merchant,tableCategorySchema.parse(JSON.parse(output)));tableCategoryDiagnostics.uniqueMerchants++;
  }
  tableCategoryDiagnostics.completed=true;return merchants.map(merchant=>results.get(merchant)!);
 }catch(error){if(signal?.aborted)throw new Error('분류 제안을 중지했어요. 선택한 행은 유지됩니다.');throw presentModelError(error);}finally{running=false;}
}

export const tableMappingDiagnostics={completed:false,chunks:0,inferenceMs:0};
export async function suggestTableColumns(headers:string[],onProgress?:(message:string)=>void){
 if(headers.length>64)throw new Error('열이 너무 많아요. 필요한 표를 나눠서 가져오세요.');
 const raw=headers.map((label,index)=>label?`${index+1}: ${label.replace(/\s+/g,' ')}`:'').filter(Boolean).join('\n');
 if(!raw.trim()||raw.length>4000)throw new Error('열 제목을 확인해 주세요.');
 if(running)throw new Error('다른 내역을 읽고 있어요. 잠시 후 다시 시도하세요.');
 running=true;const generation=modelGeneration;
 Object.assign(tableMappingDiagnostics,{completed:false,chunks:0,inferenceMs:0});const started=Date.now();
 try{
  let output='';
  if(Capacitor.isNativePlatform()){
   const {completeNative}=await import('./native-model');checkGeneration(generation);output=await completeNative(raw,tableMappingPrompt,tableMappingGrammar,150,onProgress);
  }else{
   await ensureEngine(generation,onProgress);onProgress?.('이 기기에서 표의 열을 확인하고 있어요.');checkGeneration(generation);
   let truncated=false;
   await engine!.createChatCompletion({messages:[{role:'system',content:tableMappingPrompt},{role:'user',content:extractionUserMessage(raw)}],max_tokens:150,temperature:0,grammar:tableMappingGrammar,chat_template_kwargs:{enable_thinking:false},abortSignal:AbortSignal.timeout(180000),stream:true,onData:chunk=>{if(generation!==modelGeneration)return;output+=chunk.choices[0]?.delta.content??'';tableMappingDiagnostics.chunks++;if(chunk.choices[0]?.finish_reason==='length')truncated=true;}});
   if(truncated)throw new Error('표의 열 제안을 마치지 못했어요.');
  }
  checkGeneration(generation);tableMappingDiagnostics.completed=true;tableMappingDiagnostics.inferenceMs=Date.now()-started;
  try{return validateTableMapping(JSON.parse(output),headers);}catch{throw new Error('열 제안을 확인하지 못했어요. 원문을 보고 열을 선택해 주세요.');}
 }catch(error){throw presentModelError(error);}finally{running=false;}
}
export const localModelDiagnostics={loadMs:0,inferenceMs:0,chunks:0,threads:0,error:''};
export async function releaseLocalModels(){
  modelGeneration++;const previous=engine;engine=null;
  if(Capacitor.isNativePlatform()){const {releaseNativeModel}=await import('./native-model');await releaseNativeModel();}
  if(previous)await previous.exit();
}
export async function extractLocally(raw: string,onProgress?:(message:string)=>void,signal?:AbortSignal) {
  signal?.throwIfAborted();
  if (!raw.trim() || raw.length > 12000) throw new Error('원문은 1~12,000자로 입력하세요.');
  if (running) throw new Error('다른 내역을 읽고 있어요. 잠시 후 다시 시도하세요.');
  extractionInputs(raw);
  running = true;const generation=modelGeneration;
  Object.assign(localModelDiagnostics,{inferenceMs:0,chunks:0,error:''});
  let sectionLabel='';
  const sectionProgress=(index:number,total:number)=>{checkGeneration(generation);signal?.throwIfAborted();sectionLabel=`원문 ${index}/${total}묶음`;onProgress?.(`${sectionLabel}을 읽고 있어요.`);};
  try {
    if (Capacitor.isNativePlatform()) {
      const {extractNative}=await import('./native-model');checkGeneration(generation);signal?.throwIfAborted();
      const result=await extractSections(raw,async part=>{
        checkGeneration(generation);signal?.throwIfAborted();
        const rows=await extractNative(part,message=>{if(generation===modelGeneration&&!signal?.aborted)onProgress?.(`${sectionLabel} · ${message}`);},signal);
        checkGeneration(generation);signal?.throwIfAborted();return rows;
      },sectionProgress);
      checkGeneration(generation);signal?.throwIfAborted();return result;
    }
    await ensureEngine(generation,onProgress);
    checkGeneration(generation);signal?.throwIfAborted();
    // Inference stays inside this browser. No source text is sent to an API.
    const activeEngine=engine!;
    return await extractSections(raw,async part=>{
    checkGeneration(generation);signal?.throwIfAborted();
    const messages=[{role:'system' as const,content:extractionPrompt},{role:'user' as const,content:extractionUserMessage(part)}];
    const started=Date.now();let output='';let truncated=false;
    onProgress?.(`${sectionLabel} · 이 기기에서 결제 내역을 읽고 있어요.`);checkGeneration(generation);
    await activeEngine.createChatCompletion({messages,max_tokens:extractionMaxTokens,temperature:0,grammar:extractionOutputGrammar(part),chat_template_kwargs:{enable_thinking:false},abortSignal:signal?AbortSignal.any([signal,AbortSignal.timeout(180000)]):AbortSignal.timeout(180000),stream:true,onData:chunk=>{
      if(generation!==modelGeneration)return;output+=chunk.choices[0]?.delta.content??'';localModelDiagnostics.chunks++;
      localModelDiagnostics.inferenceMs=Date.now()-started;
      if(chunk.choices[0]?.finish_reason==='length')truncated=true;
    }});
    checkGeneration(generation);signal?.throwIfAborted();
    if(truncated)throw new Error('한 번에 읽기에는 내역이 많아요. 더 짧게 나누어 가져와 주세요.');
    const result = parseExtraction(output);
    if (!result.transactions.length) throw new Error('결제 내역을 찾지 못했어요. 원문을 확인하거나 직접 기록하세요.');
    return result.transactions.map(t => prepareExtractionReview(t,part));
    },sectionProgress);
  } catch(error){localModelDiagnostics.error=error instanceof Error?error.name:'unknown';
    throw presentModelError(error);
  } finally {running=false;}
}

async function ensureEngine(generation:number,onProgress?:(message:string)=>void){
    checkGeneration(generation);
    if (!engine) {
      const { Wllama } = await import('@wllama/wllama');checkGeneration(generation);
      const loadingStarted=Date.now();onProgress?.('기기용 모델을 준비하고 있어요. 처음에는 파일을 내려받습니다.');checkGeneration(generation);
      const absolute=(path:string)=>new URL(path,window.location.href).href;
      const next = new Wllama({ default:absolute('/wasm/wllama.wasm') }, { suppressNativeLog: true, allowOffline: true });
      try{
        next.setCompat(null); // Never download an implicit third-party runtime.
        await next.loadModelFromUrl(absolute('/models/extractor.gguf'), { n_ctx: 4096,n_batch:128,n_ubatch:128,n_gpu_layers:0, n_threads: Math.min(navigator.hardwareConcurrency || 2, 4), useCache: true,reasoning:false,ctx_shift:false,progressCallback:({loaded,total})=>{if(generation===modelGeneration)onProgress?.(`기기용 모델 내려받는 중 · ${Math.round(loaded/total*100)}%`);} });
        checkGeneration(generation);
        localModelDiagnostics.loadMs=Date.now()-loadingStarted;localModelDiagnostics.threads=next.getNumThreads();
        engine = next;
      }catch(error){await next.exit().catch(()=>{});throw error;}
    }
}

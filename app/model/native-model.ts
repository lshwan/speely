import {api} from '../api';
import {Capacitor,registerPlugin,type PluginListenerHandle} from '@capacitor/core';
import {extractionPrompt,extractionMaxTokens,extractionUserMessage,parseExtraction,prepareExtractionReview} from '../../domain/extraction/extraction';
import {extractionOutputGrammar} from '../../domain/extraction/extraction-output-grammar';
import {importTextLimit} from '../../domain/extraction/import-limits';
import type {LlamaContext} from '@cantoo/capacitor-llama';

const files=registerPlugin<{
  status():Promise<{installed:boolean;path?:string;bytes:number;downloading?:boolean;downloadedBytes?:number}>;
  install(options:{token:string}):Promise<{installed:boolean;path:string}>;
}>('NativeModelFiles');

export async function nativeModelStatus(){
  return files.status();
}

let preparation:Promise<Awaited<ReturnType<typeof nativeModelStatus>>>|undefined;

export async function prepareNativeModel(){
  if(preparation)return preparation;
  const generation=nativeGeneration;

  preparation=(async()=>{
    const current=await files.status();
    checkNativeActive(generation);
    if(current.installed)return current;

    const ticket=await api<{token:string}>('/model-download-ticket','POST');
    checkNativeActive(generation);

    await files.install({token:ticket.token});
    checkNativeActive(generation);

    const installed=await files.status();
    checkNativeActive(generation);

    if(!installed.installed)throw new Error('기기 모델 준비를 확인하지 못했어요. 다시 시도해 주세요.');
    return installed;
  })();

  try{
    return await preparation;
  }finally{
    preparation=undefined;
  }
}

let context:LlamaContext|undefined;

const androidInference=registerPlugin<{
  complete(options:{id:string;system:string;user:string;grammar:string;maxTokens:number}):Promise<{text:string}>;
  completeBatch(options:{id:string;system:string;users:string[];grammar:string;maxTokens:number}):Promise<{texts:string[]}>;
  addListener(event:'batchProgress',listener:(event:{id:string;completed:number;total:number})=>void):Promise<PluginListenerHandle>;
  cancel(options:{id:string}):Promise<void>;
}>('NativeInference');

const androidRequests=new Set<string>();

let nativeGeneration=0;

function checkNativeActive(generation:number,signal?:AbortSignal){
  signal?.throwIfAborted();
  if(generation!==nativeGeneration)throw new Error('읽기가 취소됐어요.');
}

let iosRunning=false;

export async function releaseNativeModel(){
  nativeGeneration++;
  const previous=context;
  context=undefined;

  await Promise.all([...androidRequests].map(id=>androidInference.cancel({id})).concat(previous?[previous.release()]:[]));
}

export async function extractNative(raw:string,onProgress?:(message:string)=>void,signal?:AbortSignal){
  const output=await completeNative(raw,extractionPrompt,extractionOutputGrammar(raw),extractionMaxTokens,onProgress,signal);
  const parsed=parseExtraction(output);
  if(!parsed.transactions.length)throw new Error('결제 내역을 찾지 못했어요. 원문을 확인해 주세요.');
  return parsed.transactions.map(row=>prepareExtractionReview(row,raw));
}

/** One Android reservation/context per bounded import, released by the plugin on every exit. */
export async function completeNativeBatch(raws:string[],prompt:string,outputGrammar:string,maxTokens:number,onProgress?:(message:string)=>void,signal?:AbortSignal){
  if(!raws.length||raws.length>100||raws.some(raw=>!raw.length||raw.length>importTextLimit))throw new Error('읽을 묶음을 확인해 주세요.');
  signal?.throwIfAborted();

  if(Capacitor.getPlatform()!=='android'){
    const texts:string[]=[],
      generation=nativeGeneration;

    for(const [index,raw] of raws.entries()){
      if(generation!==nativeGeneration)throw new Error('읽기가 취소됐어요.');
      texts.push(await completeNative(raw,prompt,outputGrammar,maxTokens,message=>onProgress?.(`${index+1}/${raws.length} · ${message}`),signal));
    }

    if(generation!==nativeGeneration)throw new Error('읽기가 취소됐어요.');
    return texts;
  }

  const id=crypto.randomUUID(),
    generation=nativeGeneration;

  androidRequests.add(id);

  let listener:PluginListenerHandle|undefined;
  const cancel=()=>{void androidInference.cancel({id}).catch(()=>{});};

  try{
    const installed=await files.status();
    checkNativeActive(generation,signal);

    onProgress?.(installed.installed?'기기용 모델을 여는 중…':'기기용 모델 639MB를 내려받는 중…');
    checkNativeActive(generation,signal);

    if(!installed.installed)await prepareNativeModel();
    checkNativeActive(generation,signal);

    listener=await androidInference.addListener('batchProgress',event=>{
      if(event.id===id&&!signal?.aborted&&generation===nativeGeneration)
        onProgress?.(`이 기기에서 분류 제안 중 · ${event.completed}/${raws.length}`);
    });

    signal?.throwIfAborted();
    if(generation!==nativeGeneration)throw new Error('읽기가 취소됐어요.');

    signal?.addEventListener('abort',cancel,{once:true});

    onProgress?.('이 기기에서 결제 내역을 읽고 있어요.');
    checkNativeActive(generation,signal);

    const result=await androidInference.completeBatch({id,system:prompt,users:raws.map(extractionUserMessage),grammar:outputGrammar,maxTokens});

    signal?.throwIfAborted();
    if(generation!==nativeGeneration)throw new Error('읽기가 취소됐어요.');

    if(!Array.isArray(result.texts)||result.texts.length!==raws.length||result.texts.some(text=>typeof text!=='string'))
      throw new Error('읽기 결과 개수가 맞지 않아요.');

    return result.texts;
  }finally{
    signal?.removeEventListener('abort',cancel);
    androidRequests.delete(id);

    await listener?.remove();
  }
}

export async function completeNative(raw:string,prompt:string,outputGrammar:string,maxTokens:number,onProgress?:(message:string)=>void,signal?:AbortSignal){
  signal?.throwIfAborted();

  if(Capacitor.getPlatform()==='android'){
    const id=crypto.randomUUID(),
      generation=nativeGeneration;

    androidRequests.add(id);

    const cancel=()=>{void androidInference.cancel({id}).catch(()=>{});};

    try{
      const installed=await files.status();
      checkNativeActive(generation,signal);

      onProgress?.(installed.installed?'기기용 모델을 여는 중…':'기기용 모델 639MB를 내려받는 중…');
      checkNativeActive(generation,signal);

      if(!installed.installed)await prepareNativeModel();
      checkNativeActive(generation,signal);

      signal?.throwIfAborted();
      if(generation!==nativeGeneration)throw new Error('읽기가 취소됐어요.');
      signal?.addEventListener('abort',cancel,{once:true});

      onProgress?.('이 기기에서 결제 내역을 읽고 있어요.');
      checkNativeActive(generation,signal);

      const result=await androidInference.complete({id,system:prompt,user:extractionUserMessage(raw),grammar:outputGrammar,maxTokens});

      signal?.throwIfAborted();
      if(generation!==nativeGeneration)throw new Error('읽기가 취소됐어요.');
      return result.text;
    }finally{
      signal?.removeEventListener('abort',cancel);
      androidRequests.delete(id);
    }
  }

  if(iosRunning)throw new Error('다른 내역을 읽고 있어요. 잠시 후 다시 시도하세요.');
  iosRunning=true;
  const generation=nativeGeneration;

  const checkActive=()=>{
    signal?.throwIfAborted();
    if(generation!==nativeGeneration)throw new Error('읽기가 취소됐어요.');
  };

  try{
    if(!context){
      const installed=await files.status();
      checkActive();

      onProgress?.(installed.installed?'기기용 모델을 여는 중…':'기기용 모델 639MB를 내려받는 중…');
      checkNativeActive(generation,signal);

      const path=installed.installed?installed.path!:(await prepareNativeModel()).path!;
      checkActive();

      const {LlamaContext}=await import('@cantoo/capacitor-llama');
      checkActive();

      const created=await LlamaContext.from({model:path,n_ctx:4096,n_batch:128,n_threads:4,n_gpu_layers:0});

      // A context created after logout must never become the next user's cached model.
      try{
        checkActive();
      }catch(error){
        await created.release();
        throw error;
      }

      context=created;
    }

    checkActive();
    const activeContext=context;
    const cancel=()=>{void activeContext.stopCompletion().catch(()=>{});};
    signal?.addEventListener('abort',cancel,{once:true});
    let expired=false;

    const timer=setTimeout(()=>{
      expired=true;
      cancel();
    },120000);

    try{
      onProgress?.('이 기기에서 결제 내역을 읽고 있어요.');
      checkActive();

      const result=await activeContext.completion({
        messages:[{role:'system',content:prompt},{role:'user',content:extractionUserMessage(raw)}],
        grammar:outputGrammar,
        n_predict:maxTokens,
        temperature:0
      });

      checkActive();
      if(expired)throw new Error('읽는 데 시간이 오래 걸려요. 내역을 줄여 다시 시도하세요.');
      return result.text;
    }finally{
      clearTimeout(timer);
      signal?.removeEventListener('abort',cancel);
    }
  }finally{
    iosRunning=false;
  }
}

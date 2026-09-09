import {api} from './api';
import {registerPlugin} from '@capacitor/core';
import {extractionPrompt,extractionMaxTokens,extractionUserMessage,parseExtraction,prepareExtractionReview} from '../shared/extraction';
import {extractionOutputGrammar} from './extraction-output-grammar';
import type {LlamaContext} from '@cantoo/capacitor-llama';

const files=registerPlugin<{
  status():Promise<{installed:boolean;path?:string;bytes:number}>;
  install(options:{token:string}):Promise<{installed:boolean;path:string}>;
}>('NativeModelFiles');
let context:LlamaContext|undefined;
export async function releaseNativeModel(){const previous=context;context=undefined;if(previous)await previous.release();}
export async function extractNative(raw:string,onProgress?:(message:string)=>void){
  const output=await completeNative(raw,extractionPrompt,extractionOutputGrammar(raw),extractionMaxTokens,onProgress);
  const parsed=parseExtraction(output);
  if(!parsed.transactions.length)throw new Error('결제 내역을 찾지 못했어요. 원문을 확인해 주세요.');
  return parsed.transactions.map(row=>prepareExtractionReview(row,raw));
}
export async function completeNative(raw:string,prompt:string,outputGrammar:string,maxTokens:number,onProgress?:(message:string)=>void,signal?:AbortSignal){
  signal?.throwIfAborted();
  if(!context){
    const installed=await files.status();
    onProgress?.(installed.installed?'기기용 모델을 여는 중…':'기기용 모델 639MB를 내려받는 중…');
    const path=installed.installed?installed.path!:(await files.install({token:(await api<{token:string}>('/model-download-ticket','POST')).token})).path;
    const {LlamaContext}=await import('@cantoo/capacitor-llama');
    context=await LlamaContext.from({model:path,n_ctx:4096,n_batch:128,n_threads:4,n_gpu_layers:0});
  }
  signal?.throwIfAborted();
  const activeContext=context;
  const cancel=()=>{void activeContext.stopCompletion();};
  signal?.addEventListener('abort',cancel,{once:true});
  onProgress?.('이 기기에서 결제 내역을 읽고 있어요.');
  let expired=false;
  const timer=setTimeout(()=>{expired=true;void context?.stopCompletion();},120000);
  try{
    const result=await context.completion({messages:[{role:'system',content:prompt},{role:'user',content:extractionUserMessage(raw)}],grammar:outputGrammar,n_predict:maxTokens,temperature:0});
    signal?.throwIfAborted();
    if(expired)throw new Error('읽는 데 시간이 오래 걸려요. 내역을 줄여 다시 시도하세요.');
    return result.text;
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);}
}

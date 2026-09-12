import {z} from 'zod';
import {extractedTransactionSchema} from './contracts';
import {parseExtraction,prepareExtractionReview} from './extraction';
export const captureExtractionSchema=z.array(extractedTransactionSchema.extend({issues:z.array(z.string()),sourceExcerpt:z.string().max(12000),sectionIndex:z.number().int().positive(),sectionCount:z.number().int().positive()}).strict()).min(1).max(100);
export type CaptureExtraction=z.infer<typeof captureExtractionSchema>;
export function storedCaptureExtraction(record:{raw:string;extraction?:unknown;modelOutput?:unknown}):CaptureExtraction{
  if(record.modelOutput===undefined)return captureExtractionSchema.parse(record.extraction);
  const output=z.string().max(50000).parse(record.modelOutput);
  const raw=z.string().min(1).max(12000).parse(record.raw);
  // Native background output is untrusted. Reuse the app's source checks before prefill.
  return captureExtractionSchema.parse(parseExtraction(output).transactions.map(row=>({...prepareExtractionReview(row,raw),sourceExcerpt:raw,sectionIndex:1,sectionCount:1})));
}
// Dependency-injected orchestration; the real app injects only device model/storage.
export async function readCapturedRecord(options:{ownerId:string;record:{id:string;raw:string};read:(raw:string)=>Promise<unknown>;stillActive:()=>boolean;save:(ownerId:string,id:string,result:CaptureExtraction)=>Promise<void>}){
  if(!options.stillActive())return false;
  const result=captureExtractionSchema.parse(await options.read(options.record.raw));
  if(!options.stillActive())return false;
  await options.save(options.ownerId,options.record.id,result);return true;
}

export function captureReadState(record:{extraction?:unknown;modelOutput?:unknown;readAttempts?:number;nextReadAt?:number},now=Date.now()):'done'|'ready'|'waiting'|'exhausted'{
  if(record.extraction||record.modelOutput!==undefined)return 'done';
  if((record.readAttempts??0)>=3)return 'exhausted';
  return (record.nextReadAt??0)>now?'waiting':'ready';
}

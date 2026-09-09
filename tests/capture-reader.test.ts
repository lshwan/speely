import {expect,it,vi} from 'vitest';
import {readCapturedRecord,captureReadState} from '../shared/capture-reader';
const raw='삼성 승인 5,000원 카페 2026-09-08 12:00';
const result=[{issuer:'삼성',merchant:'카페',amount:5000,currency:'KRW',date:'2026-09-08',time:'12:00',kind:'purchase',installments:1,category:'카페',evidence:{issuer:'삼성',merchant:'카페',amount:'5,000원',date:'2026-09-08',time:'12:00',kind:'승인'},issues:[],sourceExcerpt:raw,sectionIndex:1,sectionCount:1}];
it('stores a validated device result without registering or acknowledging the source',async()=>{
  const read=vi.fn(async()=>result),save=vi.fn(async()=>{});
  expect(await readCapturedRecord({ownerId:'owner',record:{id:'record',raw},read,save,stillActive:()=>true})).toBe(true);
  expect(read).toHaveBeenCalledWith(raw);expect(save).toHaveBeenCalledWith('owner','record',result);
});
it('discards late model output when the account or active view changes',async()=>{
  let active=true;const save=vi.fn(async()=>{});
  expect(await readCapturedRecord({ownerId:'a',record:{id:'r',raw},read:async()=>{active=false;return result;},save,stillActive:()=>active})).toBe(false);
  expect(save).not.toHaveBeenCalled();
});
it('does not start hidden work, save malformed output, or swallow storage failure',async()=>{
  const read=vi.fn(async()=>result),save=vi.fn(async()=>{});
  await readCapturedRecord({ownerId:'a',record:{id:'r',raw},read,save,stillActive:()=>false});
  expect(read).not.toHaveBeenCalled();
  await expect(readCapturedRecord({ownerId:'a',record:{id:'r',raw},read:async()=>[{...result[0],extra:'untrusted'}],save,stillActive:()=>true})).rejects.toThrow();
  expect(save).not.toHaveBeenCalled();
  await expect(readCapturedRecord({ownerId:'a',record:{id:'r',raw},read,save:async()=>{throw new Error('storage full');},stillActive:()=>true})).rejects.toThrow('storage full');
});

it('selects retryable unfinished records while respecting persisted budget and delay',()=>{
  const rows=[{readAttempts:3,nextReadAt:0},{readAttempts:1,nextReadAt:5000},{extraction:result,readAttempts:1},{readAttempts:0}];
  expect(rows.findIndex(row=>captureReadState(row,4999)==='ready')).toBe(3);
  expect(captureReadState(rows[1],5000)).toBe('ready');
  expect(captureReadState(rows[0],999999)).toBe('exhausted');
  expect(captureReadState(rows[2],999999)).toBe('done');
});

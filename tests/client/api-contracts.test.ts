import {afterEach,expect,test,vi} from 'vitest';

vi.mock('@capacitor/core',()=>({Capacitor:{isNativePlatform:()=>false}}));

import {z} from 'zod';
import {apiGet,ApiClientError} from '../../app/api';

afterEach(()=>{
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const respondWith=(body:unknown)=>vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify(body),{status:200,headers:{'content-type':'application/json'}})));

const memberList=z.array(z.object({id:z.string(),name:z.string()}));

test('returns a response that satisfies its contract',async()=>{
  respondWith([{id:'owner',name:'가계부 주인',extra:'ignored'}]);
  await expect(apiGet(memberList,'/groups/g/members')).resolves.toEqual([{id:'owner',name:'가계부 주인'}]);
});

test('rejects a response that breaks its contract with a client error instead of passing it to the UI',async()=>{
  respondWith([{id:42}]);
  const failure=await apiGet(memberList,'/groups/g/members').catch((error:unknown)=>error);
  expect(failure).toBeInstanceOf(ApiClientError);
  expect((failure as ApiClientError).status).toBe(502);
  expect((failure as ApiClientError).message).toContain('서버 응답을 확인하지 못했어요');
});

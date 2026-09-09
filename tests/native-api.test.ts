import {afterEach,expect,it,vi} from 'vitest';
const native=vi.hoisted(()=>({platform:'ios',request:vi.fn(async(_options:unknown)=>({status:200,data:{ok:true}}))}));
vi.mock('@capacitor/core',()=>({Capacitor:{isNativePlatform:()=>true,getPlatform:()=>native.platform},CapacitorHttp:{request:native.request}}));
import {api,setCsrf} from '../src/api';
afterEach(()=>{vi.unstubAllEnvs();native.request.mockClear();native.platform='ios';});
it('allows iOS AI responses to wait for inference while keeping ordinary connections bounded',async()=>{
  vi.stubEnv('VITE_API_ORIGIN','https://api.example.test');
  await api('/groups/example/design','POST',{prompt:'test'});
  expect(native.request).toHaveBeenLastCalledWith(expect.objectContaining({connectTimeout:120000,readTimeout:120000}));
  await api('/groups/example/chat','POST',{prompt:'test'});
  expect(native.request).toHaveBeenLastCalledWith(expect.objectContaining({connectTimeout:120000}));
  await api('/me');
  expect(native.request).toHaveBeenLastCalledWith(expect.objectContaining({connectTimeout:15000}));
  native.platform='android';await api('/groups/example/chat','POST',{prompt:'test'});
  expect(native.request).toHaveBeenLastCalledWith(expect.objectContaining({connectTimeout:15000,readTimeout:120000}));
});
it('sends no-argument actions as explicit JSON and preserves CSRF and native Origin',async()=>{
  vi.stubEnv('VITE_API_ORIGIN','https://api.example.test');setCsrf('test-csrf');
  await api('/auth/logout','POST');
  expect(native.request).toHaveBeenLastCalledWith(expect.objectContaining({method:'POST',data:{},headers:{Origin:'capacitor://localhost','Content-Type':'application/json','x-csrf-token':'test-csrf'}}));
});

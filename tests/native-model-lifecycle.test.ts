import {it,expect,vi,beforeEach} from 'vitest';
const mocks=vi.hoisted(()=>({status:vi.fn(),install:vi.fn(),complete:vi.fn(),cancel:vi.fn(),api:vi.fn()}));
vi.mock('@capacitor/core',()=>({Capacitor:{getPlatform:()=> 'android'},registerPlugin:(name:string)=>name==='NativeModelFiles'?{status:mocks.status,install:mocks.install}:{complete:mocks.complete,cancel:mocks.cancel}}));
vi.mock('../src/api',()=>({api:mocks.api}));
beforeEach(()=>{vi.resetModules();vi.resetAllMocks();mocks.status.mockResolvedValue({installed:true,path:'unused'});mocks.complete.mockResolvedValue({text:'result'});mocks.cancel.mockResolvedValue(undefined);});
it('logout during model preparation prevents a later native inference',async()=>{
 let finish!:(value:unknown)=>void;mocks.status.mockReturnValue(new Promise(r=>{finish=r;}));
 const model=await import('../src/native-model');const operation=model.completeNative('raw','prompt','grammar',40);const rejected=expect(operation).rejects.toThrow('취소');
 await model.releaseNativeModel();finish({installed:true});await rejected;expect(mocks.complete).not.toHaveBeenCalled();
});
it('release during native inference cancels only its request and discards its late result',async()=>{
 let finish!:(value:unknown)=>void;mocks.complete.mockReturnValue(new Promise(r=>{finish=r;}));
 const model=await import('../src/native-model');const operation=model.completeNative('raw','prompt','grammar',40);const rejected=expect(operation).rejects.toThrow('취소');
 await vi.waitFor(()=>expect(mocks.complete).toHaveBeenCalledOnce());const id=mocks.complete.mock.calls[0][0].id;
 await model.releaseNativeModel();expect(mocks.cancel).toHaveBeenCalledWith({id});finish({text:'stale'});await rejected;
});
it('completed requests are removed before later release',async()=>{
 const model=await import('../src/native-model');await expect(model.completeNative('raw','prompt','grammar',40)).resolves.toBe('result');await model.releaseNativeModel();expect(mocks.cancel).not.toHaveBeenCalled();
});
it('passes an Activity pause cancellation through transaction extraction to its exact native request',async()=>{
 let finish!:(value:unknown)=>void;mocks.complete.mockReturnValue(new Promise(r=>{finish=r;}));
 const model=await import('../src/native-model'),controller=new AbortController();
 const operation=model.extractNative('삼성 승인 5,000원 카페',undefined,controller.signal);const rejected=expect(operation).rejects.toMatchObject({name:'AbortError'});
 await vi.waitFor(()=>expect(mocks.complete).toHaveBeenCalledOnce());const id=mocks.complete.mock.calls[0][0].id;
 controller.abort();expect(mocks.cancel).toHaveBeenCalledWith({id});finish({text:'late output'});await rejected;
});

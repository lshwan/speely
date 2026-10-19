import {it,expect,vi,beforeEach} from 'vitest';

const mocks=vi.hoisted(()=>({status:vi.fn(),install:vi.fn(),complete:vi.fn(),cancel:vi.fn(),api:vi.fn()}));

vi.mock('@capacitor/core',()=>({
  Capacitor:{getPlatform:()=> 'android'},
  registerPlugin:(name:string)=>name==='NativeModelFiles'?{status:mocks.status,install:mocks.install}:{complete:mocks.complete,cancel:mocks.cancel}
}));

vi.mock('../../app/api',()=>({api:mocks.api}));

beforeEach(()=>{
  vi.resetModules();
  vi.resetAllMocks();
  mocks.status.mockResolvedValue({installed:true,path:'unused'});
  mocks.complete.mockResolvedValue({text:'result'});
  mocks.cancel.mockResolvedValue(undefined);
});

it('logout during model preparation prevents a later native inference',async()=>{
  let finish!:(value:unknown)=>void;
  mocks.status.mockReturnValue(new Promise(r=>{finish=r;}));

  const model=await import('../../app/model/native-model');
  const operation=model.completeNative('raw','prompt','grammar',40);
  const rejected=expect(operation).rejects.toThrow('취소');

  await model.releaseNativeModel();
  finish({installed:true});
  await rejected;
  expect(mocks.complete).not.toHaveBeenCalled();
});

it('release during native inference cancels only its request and discards its late result',async()=>{
  let finish!:(value:unknown)=>void;
  mocks.complete.mockReturnValue(new Promise(r=>{finish=r;}));

  const model=await import('../../app/model/native-model');
  const operation=model.completeNative('raw','prompt','grammar',40);
  const rejected=expect(operation).rejects.toThrow('취소');

  await vi.waitFor(()=>expect(mocks.complete).toHaveBeenCalledOnce());
  const id=mocks.complete.mock.calls[0][0].id;

  await model.releaseNativeModel();
  expect(mocks.cancel).toHaveBeenCalledWith({id});
  finish({text:'stale'});
  await rejected;
});

it('completed requests are removed before later release',async()=>{
  const model=await import('../../app/model/native-model');
  await expect(model.completeNative('raw','prompt','grammar',40)).resolves.toBe('result');
  await model.releaseNativeModel();
  expect(mocks.cancel).not.toHaveBeenCalled();
});

it('passes an Activity pause cancellation through transaction extraction to its exact native request',async()=>{
  let finish!:(value:unknown)=>void;
  mocks.complete.mockReturnValue(new Promise(r=>{finish=r;}));

  const model=await import('../../app/model/native-model'),
    controller=new AbortController();

  const operation=model.extractNative('삼성 승인 5,000원 카페',undefined,controller.signal);
  const rejected=expect(operation).rejects.toMatchObject({name:'AbortError'});

  await vi.waitFor(()=>expect(mocks.complete).toHaveBeenCalledOnce());
  const id=mocks.complete.mock.calls[0][0].id;

  controller.abort();
  expect(mocks.cancel).toHaveBeenCalledWith({id});
  finish({text:'late output'});
  await rejected;
});

it('prepares a missing model through a download ticket without starting inference',async()=>{
  mocks.status.mockResolvedValueOnce({installed:false,bytes:639446688}).mockResolvedValueOnce({installed:true,bytes:639446688});
  mocks.api.mockResolvedValue({token:'synthetic-ticket'});
  mocks.install.mockResolvedValue({installed:true});

  const model=await import('../../app/model/native-model');
  await expect(model.prepareNativeModel()).resolves.toMatchObject({installed:true});

  expect(mocks.api).toHaveBeenCalledWith('/model-download-ticket','POST');
  expect(mocks.install).toHaveBeenCalledWith({token:'synthetic-ticket'});
  expect(mocks.complete).not.toHaveBeenCalled();
});

it('does not download an installed model or accept an unconfirmed installation',async()=>{
  const model=await import('../../app/model/native-model');
  await model.prepareNativeModel();
  expect(mocks.api).not.toHaveBeenCalled();
  expect(mocks.install).not.toHaveBeenCalled();

  mocks.status.mockResolvedValue({installed:false});
  mocks.api.mockResolvedValue({token:'synthetic-ticket'});
  mocks.install.mockResolvedValue({installed:true});

  await expect(model.prepareNativeModel()).rejects.toThrow('확인하지 못했어요');
});

it('shares an in-flight setup download between simultaneous preparation callers',async()=>{
  let finish!:(value:unknown)=>void;
  mocks.status.mockResolvedValueOnce({installed:false}).mockResolvedValue({installed:true});
  mocks.api.mockResolvedValue({token:'synthetic-ticket'});
  mocks.install.mockReturnValue(new Promise(r=>{finish=r;}));

  const model=await import('../../app/model/native-model'),
    first=model.prepareNativeModel(),
    second=model.prepareNativeModel();

  await vi.waitFor(()=>expect(mocks.install).toHaveBeenCalledOnce());
  finish({installed:true});
  await Promise.all([first,second]);
  expect(mocks.api).toHaveBeenCalledOnce();
  expect(mocks.complete).not.toHaveBeenCalled();
});

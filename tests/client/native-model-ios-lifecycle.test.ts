import {it,expect,vi,beforeEach,afterEach} from 'vitest';

const mocks=vi.hoisted(()=>({status:vi.fn(),from:vi.fn(),completion:vi.fn(),release:vi.fn(),stop:vi.fn()}));

vi.mock('@capacitor/core',()=>({Capacitor:{getPlatform:()=> 'ios'},registerPlugin:()=>({status:mocks.status})}));

vi.mock('@cantoo/capacitor-llama',()=>({LlamaContext:{from:mocks.from}}));

vi.mock('../../app/api',()=>({api:vi.fn()}));

const instance=()=>({completion:mocks.completion,release:mocks.release,stopCompletion:mocks.stop});

function deferred<T>(){
  let resolve!:(value:T)=>void;
  const promise=new Promise<T>(r=>{resolve=r;});
  return {promise,resolve};
}

beforeEach(()=>{
  vi.resetModules();
  vi.resetAllMocks();
  mocks.status.mockResolvedValue({installed:true,path:'synthetic-model'});
  mocks.from.mockImplementation(async()=>instance());
  mocks.completion.mockResolvedValue({text:'result'});
  mocks.release.mockResolvedValue(undefined);
  mocks.stop.mockResolvedValue(undefined);
});

afterEach(()=>vi.useRealTimers());

it('logout during status lookup prevents context creation',async()=>{
  const pending=deferred<unknown>();
  mocks.status.mockReturnValue(pending.promise);

  const model=await import('../../app/model/native-model');
  const operation=model.completeNative('raw','prompt','grammar',40);
  const rejected=expect(operation).rejects.toThrow('취소');

  await model.releaseNativeModel();
  pending.resolve({installed:true,path:'synthetic-model'});
  await rejected;
  expect(mocks.from).not.toHaveBeenCalled();
});

it.each(['logout','abort'])('%s during context creation releases it and never reuses it',async(reason)=>{
  const pending=deferred<unknown>();
  mocks.from.mockReturnValueOnce(pending.promise);

  const model=await import('../../app/model/native-model'),
    controller=new AbortController();

  const operation=model.completeNative('raw','prompt','grammar',40,undefined,controller.signal);
  const rejected=expect(operation).rejects.toThrow();

  await vi.waitFor(()=>expect(mocks.from).toHaveBeenCalledOnce());

  if(reason==='logout')await model.releaseNativeModel();
  else controller.abort();

  pending.resolve(instance());
  await rejected;
  expect(mocks.release).toHaveBeenCalledOnce();
  expect(mocks.completion).not.toHaveBeenCalled();

  await expect(model.completeNative('new','prompt','grammar',40)).resolves.toBe('result');
  expect(mocks.from).toHaveBeenCalledTimes(2);
});

it('logout discards a late completion and allows a fresh context afterwards',async()=>{
  const pending=deferred<unknown>();
  mocks.completion.mockReturnValueOnce(pending.promise);

  const model=await import('../../app/model/native-model');
  const operation=model.completeNative('raw','prompt','grammar',40);
  const rejected=expect(operation).rejects.toThrow('취소');

  await vi.waitFor(()=>expect(mocks.completion).toHaveBeenCalledOnce());
  await model.releaseNativeModel();
  expect(mocks.release).toHaveBeenCalledOnce();

  pending.resolve({text:'stale'});
  await rejected;

  await expect(model.completeNative('new','prompt','grammar',40)).resolves.toBe('result');
  expect(mocks.from).toHaveBeenCalledTimes(2);
});

it('rejects overlapping context creation but reuses the context for sequential jobs',async()=>{
  const pending=deferred<unknown>();
  mocks.from.mockReturnValueOnce(pending.promise);

  const model=await import('../../app/model/native-model');
  const first=model.completeNative('raw','prompt','grammar',40);

  await expect(model.completeNative('other','prompt','grammar',40)).rejects.toThrow('다른 내역');

  await vi.waitFor(()=>expect(mocks.from).toHaveBeenCalledOnce());
  pending.resolve(instance());
  await first;

  await expect(model.completeNative('next','prompt','grammar',40)).resolves.toBe('result');
  expect(mocks.from).toHaveBeenCalledOnce();
});

it('aborting completion stops its context and discards its late output',async()=>{
  const pending=deferred<unknown>();
  mocks.completion.mockReturnValueOnce(pending.promise);

  const model=await import('../../app/model/native-model'),
    controller=new AbortController();

  const operation=model.completeNative('raw','prompt','grammar',40,undefined,controller.signal);
  const rejected=expect(operation).rejects.toMatchObject({name:'AbortError'});

  await vi.waitFor(()=>expect(mocks.completion).toHaveBeenCalledOnce());
  controller.abort();
  expect(mocks.stop).toHaveBeenCalledOnce();
  pending.resolve({text:'stale'});
  await rejected;
});

it('release during a batch rejects the whole batch without dispatching remaining rows',async()=>{
  const pending=deferred<unknown>();
  mocks.completion.mockReturnValueOnce(pending.promise);

  const model=await import('../../app/model/native-model');
  const operation=model.completeNativeBatch(['first','second'],'prompt','grammar',40);
  const rejected=expect(operation).rejects.toThrow('취소');

  await vi.waitFor(()=>expect(mocks.completion).toHaveBeenCalledOnce());
  await model.releaseNativeModel();
  pending.resolve({text:'stale'});
  await rejected;
  expect(mocks.completion).toHaveBeenCalledOnce();
});

it('timeout stops the original context and refuses the late result',async()=>{
  const pending=deferred<unknown>();
  mocks.completion.mockReturnValueOnce(pending.promise);

  const model=await import('../../app/model/native-model');
  vi.useFakeTimers();
  const operation=model.completeNative('raw','prompt','grammar',40);
  const rejected=expect(operation).rejects.toThrow('시간이 오래');

  await vi.waitFor(()=>expect(mocks.completion).toHaveBeenCalledOnce());
  await vi.advanceTimersByTimeAsync(120000);
  expect(mocks.stop).toHaveBeenCalledOnce();
  pending.resolve({text:'late'});
  await rejected;
});

import {beforeEach,afterEach,expect,it,vi} from 'vitest';

const mocks=vi.hoisted(()=>({load:vi.fn(),complete:vi.fn(),exit:vi.fn(),compat:vi.fn(),construct:vi.fn()}));

vi.mock('@capacitor/core',()=>({Capacitor:{isNativePlatform:()=>false}}));

vi.mock('@wllama/wllama',()=>({Wllama:class{
  constructor(){
    mocks.construct();
  }

  setCompat=mocks.compat;
  loadModelFromUrl=mocks.load;
  createChatCompletion=mocks.complete;
  exit=mocks.exit;

  getNumThreads(){
    return 2;
  }
}}));

function deferred(){
  let resolve!:()=>void;
  const promise=new Promise<void>(r=>{resolve=r;});
  return {promise,resolve};
}

beforeEach(()=>{
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal('window',{location:{href:'https://speely.test/'}});
  vi.stubGlobal('navigator',{hardwareConcurrency:2});
  mocks.load.mockResolvedValue(undefined);
  mocks.exit.mockResolvedValue(undefined);
  mocks.complete.mockImplementation(async(options)=>options.onData({choices:[{delta:{content:'{"merchantColumn":1,"amountColumn":2,"dateColumn":3}'},finish_reason:'stop'}]}));
});

afterEach(()=>vi.unstubAllGlobals());

it('logout while loading discards and exits the late engine before a new job',async()=>{
  const pending=deferred();
  mocks.load.mockReturnValueOnce(pending.promise);

  const model=await import('../../app/model/local-model'),
    progress=vi.fn();

  const operation=model.suggestTableColumns(['가맹점','이용금액','이용일'],progress);
  const rejected=expect(operation).rejects.toThrow('취소');

  await vi.waitFor(()=>expect(mocks.load).toHaveBeenCalledOnce());
  await model.releaseLocalModels();
  progress.mockClear();

  mocks.load.mock.calls[0][1].progressCallback({loaded:1,total:2});

  pending.resolve();
  await rejected;
  expect(progress).not.toHaveBeenCalled();
  expect(mocks.exit).toHaveBeenCalledOnce();
  expect(mocks.complete).not.toHaveBeenCalled();

  await expect(model.suggestTableColumns(['가맹점','이용금액','이용일'])).resolves.toEqual({merchantColumn:1,amountColumn:2,dateColumn:3});
  expect(mocks.construct).toHaveBeenCalledTimes(2);
});

it.each(['columns','extraction'] as const)('logout discards late %s output and cannot mark it successful',async(kind)=>{
  const pending=deferred();
  mocks.complete.mockReturnValueOnce(pending.promise);

  const model=await import('../../app/model/local-model');
  const operation=kind==='columns'?model.suggestTableColumns(['가맹점','이용금액','이용일']):model.extractLocally('삼성카드 승인 5,000원 KRW 다정카페 2026-09-20 12:30 일시불');

  const rejected=expect(operation).rejects.toThrow('취소');
  await vi.waitFor(()=>expect(mocks.complete).toHaveBeenCalledOnce());

  await model.releaseLocalModels();
  expect(mocks.exit).toHaveBeenCalledOnce();

  mocks.complete.mock.calls[0][0].onData({choices:[{delta:{content:'{"merchantColumn":1,"amountColumn":2,"dateColumn":3}'},finish_reason:'stop'}]});

  pending.resolve();
  await rejected;
  expect(model.tableMappingDiagnostics.completed).toBe(false);
  expect(model.localModelDiagnostics.chunks).toBe(0);
});

it('failed loading exits the partial engine and permits a clean retry',async()=>{
  mocks.load.mockRejectedValueOnce(new Error('synthetic loading failure'));

  const model=await import('../../app/model/local-model');
  await expect(model.suggestTableColumns(['가맹점','이용금액','이용일'])).rejects.toThrow('synthetic loading failure');
  expect(mocks.exit).toHaveBeenCalledOnce();

  await expect(model.suggestTableColumns(['가맹점','이용금액','이용일'])).resolves.toEqual({merchantColumn:1,amountColumn:2,dateColumn:3});
  expect(mocks.construct).toHaveBeenCalledTimes(2);
});

it('sequential successful jobs reuse their engine, while overlapping jobs remain rejected',async()=>{
  const pending=deferred();
  mocks.load.mockReturnValueOnce(pending.promise);
  const model=await import('../../app/model/local-model');
  const first=model.suggestTableColumns(['가맹점','이용금액','이용일']);

  await expect(model.suggestTableColumns(['가맹점','이용금액','이용일'])).rejects.toThrow('다른 내역');
  pending.resolve();
  await first;

  await expect(model.suggestTableColumns(['가맹점','이용금액','이용일'])).resolves.toEqual({merchantColumn:1,amountColumn:2,dateColumn:3});
  expect(mocks.construct).toHaveBeenCalledOnce();
  expect(mocks.exit).not.toHaveBeenCalled();
});

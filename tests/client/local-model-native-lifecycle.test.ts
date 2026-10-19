import {beforeEach,expect,it,vi} from 'vitest';

const mocks=vi.hoisted(()=>({extract:vi.fn(),complete:vi.fn(),batch:vi.fn(),release:vi.fn()}));

vi.mock('@capacitor/core',()=>({
  Capacitor:{isNativePlatform:()=>true,getPlatform:()=> 'android'},
  registerPlugin:()=>({cancel:async()=>{}})
}));

vi.mock('../../app/model/native-model',()=>({
  extractNative:mocks.extract,
  completeNative:mocks.complete,
  completeNativeBatch:mocks.batch,
  releaseNativeModel:mocks.release
}));

const first='삼성카드 승인 5,000원 다정카페 2026-09-20 10:20';

const second='삼성카드 승인 8,000원 다정식당 2026-09-20 12:20';

const row={merchant:'다정카페',amount:5000};

beforeEach(async()=>{
  vi.resetModules();
  vi.resetAllMocks();
  mocks.extract.mockResolvedValue([row]);
  mocks.release.mockResolvedValue(undefined);
  mocks.batch.mockResolvedValue(['{"category":"카페"}']);
  mocks.complete.mockResolvedValue('{}');
  await import('../../app/model/native-model');
});

it.each(['extraction','columns'] as const)('release before native module resolves prevents starting %s',async(kind)=>{
  const model=await import('../../app/model/local-model');
  const pending=kind==='extraction'?model.extractLocally(first):model.suggestTableColumns(['가맹점','금액','일자']);
  const rejected=expect(pending).rejects.toThrow('취소');

  await model.releaseLocalModels();
  await rejected;

  expect(mocks.extract).not.toHaveBeenCalled();
  expect(mocks.batch).not.toHaveBeenCalled();
  expect(mocks.complete).not.toHaveBeenCalled();
});

it('release at the second section prevents a new native job and discards the first section',async()=>{
  const model=await import('../../app/model/local-model');
  let released:Promise<void>|undefined;

  const operation=model.extractLocally(first+'\n\n'+second,message=>{
    if(message.startsWith('원문 2/2'))released=model.releaseLocalModels();
  });

  await expect(operation).rejects.toThrow('취소');
  await released;

  expect(mocks.extract).toHaveBeenCalledTimes(1);
  await expect(model.extractLocally(second)).resolves.toHaveLength(1);
});

it('late final native result and progress are discarded after release',async()=>{
  let resolve!:(value:unknown[])=>void;
  mocks.extract.mockReturnValueOnce(new Promise(r=>{resolve=r;}));

  const model=await import('../../app/model/local-model'),
    progress=vi.fn();

  const operation=model.extractLocally(first,progress);
  const rejected=expect(operation).rejects.toThrow('취소');

  await vi.waitFor(()=>expect(mocks.extract).toHaveBeenCalledOnce());

  await model.releaseLocalModels();
  progress.mockClear();

  mocks.extract.mock.calls[0][1]('late progress');
  resolve([row]);
  await rejected;

  expect(progress).not.toHaveBeenCalled();
});

it('successful native sections retain every source and their order',async()=>{
  mocks.extract.mockResolvedValueOnce([row]).mockResolvedValueOnce([{merchant:'다정식당',amount:8000}]);

  const model=await import('../../app/model/local-model');
  const rows=await model.extractLocally(first+'\n\n'+second);

  expect(rows.map(r=>r.amount)).toEqual([5000,8000]);
  expect(rows.map(r=>r.sectionIndex)).toEqual([1,2]);

  expect(rows.map(r=>r.sourceExcerpt).join('')).toBe(first+'\n\n'+second);
});

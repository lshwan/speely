import {beforeEach,expect,test,vi} from 'vitest';

const mock=vi.hoisted(()=>({
  status:vi.fn(),
  completeBatch:vi.fn(),
  cancel:vi.fn(),
  remove:vi.fn(),
  addListener:vi.fn(),
  listener:undefined as undefined|((event:{id:string;completed:number;total:number})=>void),
}));

vi.mock('@capacitor/core',()=>({
  Capacitor:{getPlatform:()=> 'android'},
  registerPlugin:(name:string)=>name==='NativeModelFiles'?{status:mock.status}:{completeBatch:mock.completeBatch,cancel:mock.cancel,addListener:mock.addListener}
}));

vi.mock('../../app/api',()=>({api:vi.fn()}));

import {completeNativeBatch,releaseNativeModel} from '../../app/model/native-model';

beforeEach(()=>{
  vi.clearAllMocks();
  mock.status.mockResolvedValue({installed:true});
  mock.cancel.mockResolvedValue(undefined);
  mock.remove.mockResolvedValue(undefined);

  mock.addListener.mockImplementation(async(_event,listener)=>{
    mock.listener=listener;
    return {remove:mock.remove};
  });

  mock.completeBatch.mockResolvedValue({texts:['one','two']});
});

test('one batch preserves input/output order and filters progress from unrelated jobs',async()=>{
  const progress=vi.fn();

  mock.completeBatch.mockImplementation(async(options)=>{
    expect(progress).toHaveBeenCalledWith('이 기기에서 결제 내역을 읽고 있어요.');

    expect(options.users).toHaveLength(2);
    expect(options.users[0]).toContain('first');
    expect(options.users[1]).toContain('second');

    mock.listener?.({id:'unrelated',completed:99,total:99});
    mock.listener?.({id:options.id,completed:1,total:2});

    return {texts:['one','two']};
  });

  expect(await completeNativeBatch(['first','second'],'system','grammar',40,progress)).toEqual(['one','two']);

  expect(mock.completeBatch).toHaveBeenCalledTimes(1);
  expect(progress.mock.calls.flat().join(' ')).not.toContain('99');

  expect(progress).toHaveBeenCalledWith('이 기기에서 분류 제안 중 · 1/2');
  expect(mock.remove).toHaveBeenCalledOnce();
});

test('abort cancels native work, discards late results and removes listener',async()=>{
  const controller=new AbortController();

  mock.completeBatch.mockImplementation(async()=>{
    controller.abort();
    return {texts:['one','two']};
  });

  await expect(completeNativeBatch(['first','second'],'system','grammar',40,undefined,controller.signal)).rejects.toThrow();

  expect(mock.cancel).toHaveBeenCalledWith({id:mock.completeBatch.mock.calls[0][0].id});
  expect(mock.remove).toHaveBeenCalledOnce();
});

test('release invalidates an in-flight batch even if native returns late',async()=>{
  mock.completeBatch.mockImplementation(async()=>{
    await releaseNativeModel();
    return {texts:['one','two']};
  });

  await expect(completeNativeBatch(['first','second'],'system','grammar',40)).rejects.toThrow('취소');

  expect(mock.cancel).toHaveBeenCalledOnce();
  expect(mock.remove).toHaveBeenCalledOnce();
});

test('abort while listener is being installed never dispatches inference',async()=>{
  const controller=new AbortController();

  mock.addListener.mockImplementation(async()=>{
    controller.abort();
    return {remove:mock.remove};
  });

  await expect(completeNativeBatch(['first'],'system','grammar',40,undefined,controller.signal)).rejects.toThrow();

  expect(mock.completeBatch).not.toHaveBeenCalled();
  expect(mock.remove).toHaveBeenCalledOnce();
});

test('missing results and native failures do not return partial success',async()=>{
  mock.completeBatch.mockResolvedValueOnce({texts:['one']});
  await expect(completeNativeBatch(['first','second'],'system','grammar',40)).rejects.toThrow('개수');
  mock.completeBatch.mockRejectedValueOnce(new Error('native failure'));
  await expect(completeNativeBatch(['first'],'system','grammar',40)).rejects.toThrow('native failure');
  expect(mock.remove).toHaveBeenCalledTimes(2);
});

test('empty or oversized batches cannot start native work',async()=>{
  for(const raws of [[],Array(101).fill('merchant'),[''],['x'.repeat(12001)]])
    await expect(completeNativeBatch(raws,'system','grammar',40)).rejects.toThrow();

  expect(mock.status).not.toHaveBeenCalled();
  expect(mock.completeBatch).not.toHaveBeenCalled();
});

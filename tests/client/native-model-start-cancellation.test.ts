import {beforeEach,expect,it,vi} from 'vitest';

const m=vi.hoisted(()=>({
  platform:'android',
  status:vi.fn(),
  install:vi.fn(),
  api:vi.fn(),
  complete:vi.fn(),
  batch:vi.fn(),
  cancel:vi.fn(),
  listen:vi.fn(),
  remove:vi.fn(),
  from:vi.fn(),
  release:vi.fn()
}));

vi.mock('@capacitor/core',()=>({
  Capacitor:{getPlatform:()=>m.platform},
  registerPlugin:(name:string)=>name==='NativeModelFiles'?{status:m.status,install:m.install}:{complete:m.complete,completeBatch:m.batch,cancel:m.cancel,addListener:m.listen}
}));

vi.mock('../../app/api',()=>({api:m.api}));

vi.mock('@cantoo/capacitor-llama',()=>({LlamaContext:{from:m.from}}));

beforeEach(()=>{
  vi.resetModules();
  vi.resetAllMocks();
  m.platform='android';
  m.status.mockResolvedValue({installed:true,path:'synthetic'});
  m.install.mockResolvedValue({installed:true});
  m.api.mockResolvedValue({token:'synthetic'});
  m.complete.mockResolvedValue({text:'result'});
  m.batch.mockResolvedValue({texts:['result']});
  m.cancel.mockResolvedValue(undefined);
  m.release.mockResolvedValue(undefined);
  m.listen.mockResolvedValue({remove:m.remove});
  m.from.mockResolvedValue({completion:m.complete,release:m.release,stopCompletion:m.cancel});
});

for(const kind of ['android-single','android-batch','ios-single'] as const){
  const start=async(progress?:(message:string)=>void)=>{
    m.platform=kind.startsWith('ios')?'ios':'android';
    const model=await import('../../app/model/native-model');

    return {
      model,
      run:()=>kind==='android-batch'?model.completeNativeBatch(['raw'],'system','grammar',40,progress):model.completeNative('raw','system','grammar',40,progress)
    };
  };

  it(`${kind}: logout during status does not begin a missing-model download or emit progress`,async()=>{
    let finish!:(value:unknown)=>void;
    m.status.mockReturnValueOnce(new Promise(r=>{finish=r;}));
    const progress=vi.fn();
    const {model,run}=await start(progress);

    const pending=run();
    const outcome=pending.then(()=>null,error=>error);

    await model.releaseNativeModel();
    finish({installed:false});
    expect(await outcome).toMatchObject({message:expect.stringContaining('취소')});

    expect(progress).not.toHaveBeenCalled();
    expect(m.api).not.toHaveBeenCalled();
    expect(m.install).not.toHaveBeenCalled();
    expect(m.listen).not.toHaveBeenCalled();
  });

  it(`${kind}: logout from preparation progress cannot start download`,async()=>{
    m.status.mockResolvedValue({installed:false});
    let release:Promise<void>|undefined;

    const {model,run}=await start(()=>{release=model.releaseNativeModel();});

    await expect(run()).rejects.toThrow('취소');
    await release;

    expect(m.api).not.toHaveBeenCalled();
    expect(m.install).not.toHaveBeenCalled();
    expect(m.from).not.toHaveBeenCalled();
  });

  it(`${kind}: logout from inference progress cannot start inference`,async()=>{
    let release:Promise<void>|undefined;

    const {model,run}=await start(message=>{
      if(message==='이 기기에서 결제 내역을 읽고 있어요.')release=model.releaseNativeModel();
    });

    await expect(run()).rejects.toThrow('취소');
    await release;

    expect(m.complete).not.toHaveBeenCalled();
    expect(m.batch).not.toHaveBeenCalled();
  });
}

it('logout while acquiring a download ticket prevents starting installation',async()=>{
  m.status.mockResolvedValue({installed:false});
  let finish!:(value:unknown)=>void;
  m.api.mockReturnValue(new Promise(r=>{finish=r;}));

  const model=await import('../../app/model/native-model');
  const pending=model.prepareNativeModel();
  const outcome=pending.then(()=>null,error=>error);

  await vi.waitFor(()=>expect(m.api).toHaveBeenCalledOnce());
  await model.releaseNativeModel();
  finish({token:'expired-account-ticket'});

  expect(await outcome).toMatchObject({message:expect.stringContaining('취소')});
  expect(m.install).not.toHaveBeenCalled();
});

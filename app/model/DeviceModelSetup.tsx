import {useEffect,useRef,useState} from 'react';
import {nativeModelStatus,prepareNativeModel} from './native-model';

export function DeviceModelSetup(){
  const [status,setStatus]=useState<Awaited<ReturnType<typeof nativeModelStatus>>|null>(null);

  const [busy,setBusy]=useState(false),
    [error,setError]=useState(''),
    [statusError,setStatusError]=useState(false);

  const mounted=useRef(false);

  useEffect(()=>{
    mounted.current=true;

    let active=true,
      timer:ReturnType<typeof setTimeout>;

    const poll=async()=>{
      try{
        const next=await nativeModelStatus();

        if(active){
          setStatus(next);
          setStatusError(false);
        }
      }catch{
        if(active)setStatusError(true);
      }finally{
        if(active)timer=setTimeout(()=>void poll(),1000);
      }
    };

    void poll();

    return()=>{
      active=false;
      mounted.current=false;
      clearTimeout(timer);
    };
  },[]);

  const downloading=busy||status?.downloading===true;
  const percent=Math.max(0,Math.min(100,Math.round((status?.downloadedBytes??0)/(status?.bytes||639446688)*100)));

  async function prepare(){
    if(downloading)return;
    setBusy(true);
    setError('');

    try{
      const next=await prepareNativeModel();
      if(mounted.current)setStatus(next);
    }
    catch{
      if(mounted.current)setError('모델을 준비하지 못했어요. 연결과 저장 공간을 확인하고 다시 시도해 주세요.');
    }
    finally{
      if(mounted.current)setBusy(false);
    }
  }

  return <section aria-label="기기 모델 준비">
    <h3>기기에서 읽을 준비</h3>
    <p role="status">
      {status?.installed?'기기 모델 준비 완료':downloading?(percent===100?'다운로드한 모델을 확인하고 있어요.':`기기 모델 다운로드 중 · ${percent}%`):status?'기기 모델을 준비해 주세요.':'기기 모델 확인 중…'}
    </p>
    {!status?.installed&&<>
      <p className="muted">약 640MB를 한 번 내려받습니다. Wi-Fi 연결을 권장해요. 다운로드 중에는 앱을 열어 두세요. 준비한 뒤에는 인터넷 없이 카드 내역을 읽을 수 있고, 결과 등록과 공유에는 연결이 필요합니다.</p>
      {downloading&&<progress aria-label="기기 모델 다운로드" max={100} value={percent}/>}
      <button className="secondary" disabled={downloading||!status} onClick={()=>void prepare()}>
        {downloading?'모델 준비 중…':'기기 모델 다운로드'}
      </button>
    </>}
    {(error||statusError)&&<p role="alert" className="error">{error||'기기 모델 상태를 확인하지 못했어요. 잠시 뒤 다시 확인해 주세요.'}</p>}
  </section>;
}

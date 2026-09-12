import {useEffect,useState} from 'react';
import {capture,isAndroid} from './capture';
import {readCapturedRecord,captureReadState} from '../shared/capture-reader';
let occupied=false;
export function useCaptureReader(ownerId:string|undefined,paused:boolean){
  const [message,setMessage]=useState('');
  useEffect(()=>{
    if(!isAndroid||!ownerId||paused){setMessage('');return;}
    let stopped=false;let timer:ReturnType<typeof setTimeout>;
    const active=()=>!stopped&&document.visibilityState==='visible';
    async function tick(){
      let acquired=false;
      try{
        if(!active()||occupied)return;
        occupied=true;acquired=true;
        const status=await capture.status();
        if(!active()||!status.enabled||!status.autoRead)return;
        const inbox=await capture.pending({ownerId:ownerId!});
        const record=inbox.records.find(row=>captureReadState(row)==='ready'&&!(status.backgroundRead&&row.backgroundResume));
        if(!record)return;
        if(!active())return;
        const {attempt}=await capture.beginRead({ownerId:ownerId!,id:record.id});
        if(!attempt||!active())return;
        if(active())window.dispatchEvent(new Event('speely-capture-updated'));
        try{
          setMessage('수집한 결제 알림을 기기에서 읽고 있어요.');
          const saved=await readCapturedRecord({ownerId:ownerId!,record,stillActive:active,read:async raw=>{
            const {extractLocally}=await import('./local-model');return extractLocally(raw);
          },save:async(ownerId,id,result)=>{await capture.saveExtraction({ownerId,id,attemptId:attempt.attemptId,extraction:JSON.stringify(result)});}});
          if(saved&&active()){setMessage('읽은 알림이 있어요. 설정의 확인 대기함에서 확인하세요.');window.dispatchEvent(new Event('speely-capture-updated'));}
        }catch{if(active()){setMessage(attempt.readAttempts>=3?'자동 읽기를 3회 시도했어요. 확인 대기함에서 직접 다시 읽어 주세요.':'자동 읽기를 완료하지 못했어요. 잠시 뒤 앱을 보고 있을 때 다시 시도합니다.');window.dispatchEvent(new Event('speely-capture-updated'));}}
      }catch{if(active())setMessage('기기 확인 대기함을 읽지 못했어요.');}
      finally{if(acquired)occupied=false;if(!stopped)timer=setTimeout(()=>void tick(),10000);}
    }
    void tick();
    return()=>{stopped=true;clearTimeout(timer);};
  },[ownerId,paused]);
  return message;
}

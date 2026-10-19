import {decodeStatementText} from '../../shared/extraction/statement-text';
export async function readStatementFile(file:File):Promise<string>{
  const workbook=/\.(xlsx|xls)$/i.test(file.name);
  if(file.size>(workbook?2_000_000:50000))throw new Error(workbook?'2MB 이하의 엑셀 파일을 선택하세요.':'50KB 이하의 텍스트 파일을 선택하세요.');
  const buffer=await file.arrayBuffer();
  if(!workbook)return decodeStatementText(buffer);
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./workbook.worker.ts',import.meta.url),{type:'module'});
    const finish=(text?:string,error?:string)=>{clearTimeout(timer);worker.terminate();if(error)reject(new Error(error));else resolve(text!);};
    const timer=setTimeout(()=>finish(undefined,'엑셀을 읽는 시간이 초과됐어요. 필요한 표를 나눠서 가져오세요.'),15000);
    worker.onmessage=event=>finish(event.data.text,event.data.error);
    worker.onerror=()=>finish(undefined,'엑셀 파일을 읽지 못했어요. 표를 복사해 가져와 주세요.');
    worker.postMessage(buffer,[buffer]);
  });
}

import {ExtractionSectionError} from './extraction/extraction-batch';

export function modelFailureMessage(error:unknown):string|undefined {
  if(!(error instanceof Error))return;
  const name=error instanceof ExtractionSectionError?error.sourceErrorName??error.name:error.name;

  if(name==='QuotaExceededError'||error.message==='QuotaExceededError')
    return '브라우저에 기기용 모델을 저장할 공간이 부족해요. 기기의 여유 공간을 확인해 주세요. 비공개 창을 사용 중이라면 일반 창에서도 시도해 주세요. 입력한 원문은 그대로 남아 있습니다.';

  if(/abort|timeout|timed out/i.test(name+' '+error.message))return '기기에서 읽는 데 시간이 오래 걸려요. 내역을 줄여 다시 시도해 주세요.';
}

// Friendly guidance must not erase the failed section used by the local UI.
export function presentModelError(error:unknown):unknown {
  const message=modelFailureMessage(error);
  if(!message)return error;

  if(error instanceof ExtractionSectionError)
    return new ExtractionSectionError(error.sectionIndex,error.sectionCount,message,error.sourceErrorName);

  return new Error(message);
}

import {extractSections,ExtractionSectionError} from '../../domain/extraction/extraction-batch';
import {it,expect} from 'vitest';
import {modelFailureMessage,presentModelError} from '../../domain/model-errors';

it('handles browser quota errors and worker-reported quota names without suggesting data deletion',()=>{
  for(const error of [new DOMException('Storage quota exceeded','QuotaExceededError'),new Error('QuotaExceededError')]){
    expect(modelFailureMessage(error)).toContain('입력한 원문은 그대로');
    expect(modelFailureMessage(error)).not.toContain('삭제');
  }
});

it('retains timeout guidance and does not reclassify unrelated model errors',()=>{
  expect(modelFailureMessage(new DOMException('Aborted','AbortError'))).toContain('시간이 오래');
  expect(modelFailureMessage(new Error('Invalid model format'))).toBeUndefined();
});

it('retains failed batch position when presenting a timeout without retaining raw source',async()=>{
  let index=0;
  let failure:unknown;

  try{
    await extractSections('첫 원문\n\n비공개 둘째 원문',async()=>{
      if(++index===2)throw new DOMException('The operation timed out','TimeoutError');
      return [{amount:5000}];
    });
  }catch(error){
    failure=presentModelError(error);
  }

  expect(failure).toBeInstanceOf(ExtractionSectionError);
  expect(failure).toMatchObject({sectionIndex:2,sectionCount:2});
  expect((failure as Error).message).toContain('시간이 오래');
  expect((failure as Error).message).toContain('아직 등록된 내역은 없습니다');
  expect(JSON.stringify(failure)).not.toContain('비공개 둘째 원문');
});

it('does not invent a section before model loading or erase unrecognized errors',()=>{
  const quota=presentModelError(new DOMException('Storage quota exceeded','QuotaExceededError'));
  expect(quota).not.toBeInstanceOf(ExtractionSectionError);
  expect((quota as Error).message).toContain('입력한 원문은 그대로');
  const original=new ExtractionSectionError(1,2,'모델 응답이 잘못됐어요');
  expect(presentModelError(original)).toBe(original);
});

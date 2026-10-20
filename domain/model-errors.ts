/** Friendly guidance for failures of the on-device model; other errors pass through unchanged. */
export function modelFailureMessage(error: unknown): string | undefined {
  if (!(error instanceof Error)) return;

  if (error.name === 'QuotaExceededError' || error.message === 'QuotaExceededError')
    return '브라우저에 기기용 모델을 저장할 공간이 부족해요. 기기의 여유 공간을 확인해 주세요. 비공개 창을 사용 중이라면 일반 창에서도 시도해 주세요.';

  if (/abort|timeout|timed out/i.test(error.name + ' ' + error.message))
    return '디자인을 만드는 데 시간이 오래 걸려요. 요청을 줄여 다시 시도해 주세요.';
}

export function presentModelError(error: unknown): unknown {
  const message = modelFailureMessage(error);
  return message ? new Error(message) : error;
}

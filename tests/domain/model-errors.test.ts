import { it, expect } from 'vitest';
import { modelFailureMessage, presentModelError } from '../../domain/model-errors';

it('handles browser quota errors and worker-reported quota names without suggesting data deletion', () => {
  for (const error of [
    new DOMException('Storage quota exceeded', 'QuotaExceededError'),
    new Error('QuotaExceededError'),
  ]) {
    expect(modelFailureMessage(error)).toContain('여유 공간');
    expect(modelFailureMessage(error)).not.toContain('삭제');
  }
});

it('turns timeouts into design guidance and leaves unrelated model errors unchanged', () => {
  expect(modelFailureMessage(new DOMException('Aborted', 'AbortError'))).toContain('시간이 오래');
  expect(
    presentModelError(new DOMException('The operation timed out', 'TimeoutError')),
  ).toMatchObject({ message: expect.stringContaining('디자인') });

  const unrelated = new Error('Invalid model format');
  expect(modelFailureMessage(unrelated)).toBeUndefined();
  expect(presentModelError(unrelated)).toBe(unrelated);
});

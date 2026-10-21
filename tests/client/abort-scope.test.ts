import { afterEach, expect, test, vi } from 'vitest';
import { abortScope } from '../../app/abort-scope';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('forwards the first cancellation reason and removes all listeners', () => {
  const a = new AbortController(),
    b = new AbortController();

  const removeA = vi.spyOn(a.signal, 'removeEventListener'),
    removeB = vi.spyOn(b.signal, 'removeEventListener');

  const scope = abortScope([a.signal, b.signal]);

  b.abort('account released');
  a.abort('later');

  expect(scope.signal.aborted).toBe(true);
  expect(scope.signal.reason).toBe('account released');

  expect(removeA).toHaveBeenCalledTimes(1);
  expect(removeB).toHaveBeenCalledTimes(1);

  scope.dispose();
  expect(removeA).toHaveBeenCalledTimes(1);
});

test('already aborted input cancels immediately without leaving timers', () => {
  vi.useFakeTimers();
  const a = new AbortController();
  a.abort('closed');

  const scope = abortScope([undefined, a.signal], 100);

  expect(scope.signal.reason).toBe('closed');
  expect(vi.getTimerCount()).toBe(0);
});

test('deadline aborts and successful disposal removes timers and listeners', () => {
  vi.useFakeTimers();
  const a = new AbortController();

  const completed = abortScope([a.signal], 100);
  completed.dispose();

  const timed = abortScope([], 100);
  vi.advanceTimersByTime(100);

  expect(timed.signal.aborted).toBe(true);
  expect(timed.signal.reason.name).toBe('TimeoutError');

  a.abort();
  expect(completed.signal.aborted).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

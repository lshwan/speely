import { it, expect, vi, afterEach } from 'vitest';
import { withMailDeadline } from '../../server/mail/mail-deadline';

afterEach(() => vi.useRealTimers());

it('aborts a hanging provider and rejects at the deadline', async () => {
  vi.useFakeTimers();
  let signal: AbortSignal | undefined;

  const pending = withMailDeadline(async s => {
    signal = s;
    await new Promise(() => {});
  }, 100);

  const rejected = expect(pending).rejects.toThrow('timed out');
  await vi.advanceTimersByTimeAsync(100);
  await rejected;
  expect(signal?.aborted).toBe(true);
});

it('preserves success and clears the deadline', async () => {
  vi.useFakeTimers();
  let signal: AbortSignal | undefined;

  await withMailDeadline(async s => {
    signal = s;
  }, 100);
  await vi.advanceTimersByTimeAsync(200);
  expect(signal?.aborted).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

it('clears timers on a synchronous provider error', async () => {
  vi.useFakeTimers();
  await expect(
    withMailDeadline(() => {
      throw Error('provider');
    }, 100),
  ).rejects.toThrow('provider');
  expect(vi.getTimerCount()).toBe(0);
});

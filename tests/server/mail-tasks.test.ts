import { it, expect, vi, afterEach } from 'vitest';
import { MailTasks } from '../../server/mail/mail-tasks';

afterEach(() => vi.useRealTimers());

it('bounds pending delivery and retires timed-out tokens even if the adapter ignores abort', async () => {
  vi.useFakeTimers();

  const tasks = new MailTasks(100, 1),
    failed = vi.fn();

  let signal: AbortSignal | undefined;

  expect(
    tasks.start(async s => {
      signal = s;
      await new Promise(() => {});
    }, failed),
  ).toBe(true);

  expect(tasks.start(async () => {}, failed)).toBe(false);

  await vi.advanceTimersByTimeAsync(100);
  expect(signal?.aborted).toBe(true);
  expect(failed).toHaveBeenCalledTimes(1);
  expect(tasks.available).toBe(true);
  await tasks.close();
});

it('shutdown retires pending tokens and refuses new delivery without waiting for the provider', async () => {
  const tasks = new MailTasks(),
    failed = vi.fn(),
    deliver = vi.fn(async () => new Promise<void>(() => {}));

  tasks.start(deliver, failed);
  await tasks.close();
  expect(failed).toHaveBeenCalledTimes(1);
  expect(deliver).not.toHaveBeenCalled();
  expect(tasks.start(async () => {}, failed)).toBe(false);
});

it('successful delivery preserves the token and clears its deadline', async () => {
  vi.useFakeTimers();

  const tasks = new MailTasks(100),
    failed = vi.fn();

  tasks.start(async () => {}, failed);
  await vi.advanceTimersByTimeAsync(200);
  expect(failed).not.toHaveBeenCalled();
  await tasks.close();
});

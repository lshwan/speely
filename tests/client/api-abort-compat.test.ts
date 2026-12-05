import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));

import { z } from 'zod';
import { apiSend } from '../../app/api';

const anyReply = z.unknown();

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(AbortSignal, 'any').mockImplementation(() => {
    throw new Error('unavailable');
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function pendingFetch() {
  const fetch = vi.fn(
    (_url: unknown, options: RequestInit) =>
      new Promise((_resolve, reject) => {
        options.signal!.addEventListener('abort', () => reject(options.signal!.reason), {
          once: true,
        });
      }),
  );

  vi.stubGlobal('fetch', fetch);
  return fetch;
}

test('browser request preserves explicit cancellation without AbortSignal.any', async () => {
  const fetch = pendingFetch(),
    controller = new AbortController();

  const operation = apiSend(anyReply, '/categories/suggest', {
    method: 'POST',
    body: { merchants: ['합성가게'] },
    signal: controller.signal,
  });
  const assertion = expect(operation).rejects.toMatchObject({ name: 'AbortError' });

  controller.abort();
  await assertion;
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

test('write timeout remains uncertain 504 and does not retry the request', async () => {
  const fetch = pendingFetch();
  const operation = apiSend(anyReply, '/categories/suggest', {
    method: 'POST',
    body: {},
    signal: new AbortController().signal,
  });

  const assertion = expect(operation).rejects.toMatchObject({ status: 504 });

  await vi.advanceTimersByTimeAsync(30000);
  await assertion;

  expect(fetch).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

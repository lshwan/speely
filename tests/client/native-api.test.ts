import { afterEach, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  platform: 'ios',
  request: vi.fn(
    async (
      _options: unknown,
    ): Promise<{ status: number; data: unknown; headers?: Record<string, string> }> => ({
      status: 200,
      data: { ok: true },
    }),
  ),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => native.platform },
  CapacitorHttp: { request: native.request },
}));

import { z } from 'zod';
import { apiGet, apiSend, ApiClientError, setCsrf } from '../../app/api';

const anyReply = z.unknown();

afterEach(() => {
  vi.unstubAllEnvs();
  native.request.mockClear();
  native.platform = 'ios';
});

it.each(['ios', 'android'])(
  'preserves 429 status and explains native %s Retry-After without replaying a write',
  async platform => {
    vi.stubEnv('VITE_API_ORIGIN', 'https://api.example.test');
    native.platform = platform;

    native.request.mockResolvedValueOnce({
      status: 429,
      data: { error: '잠시 후 다시 시도하세요.' },
      headers: { 'Retry-After': '43' },
    });
    await expect(
      apiSend(anyReply, '/groups/example/transactions', {
        method: 'POST',
        body: { transactions: [] },
      }),
    ).rejects.toMatchObject({ status: 429, message: expect.stringContaining('43초') });
    expect(native.request).toHaveBeenCalledTimes(1);
  },
);

it('allows iOS AI responses to wait for inference while keeping ordinary connections bounded', async () => {
  vi.stubEnv('VITE_API_ORIGIN', 'https://api.example.test');
  await apiSend(anyReply, '/groups/example/design', { method: 'POST', body: { prompt: 'test' } });
  expect(native.request).toHaveBeenLastCalledWith(
    expect.objectContaining({ connectTimeout: 120000, readTimeout: 120000 }),
  );
  await apiSend(anyReply, '/groups/example/chat', { method: 'POST', body: { prompt: 'test' } });
  expect(native.request).toHaveBeenLastCalledWith(
    expect.objectContaining({ connectTimeout: 120000 }),
  );
  await apiGet(anyReply, '/me');
  expect(native.request).toHaveBeenLastCalledWith(
    expect.objectContaining({ connectTimeout: 15000 }),
  );

  native.platform = 'android';
  await apiSend(anyReply, '/groups/example/chat', { method: 'POST', body: { prompt: 'test' } });

  expect(native.request).toHaveBeenLastCalledWith(
    expect.objectContaining({ connectTimeout: 15000, readTimeout: 120000 }),
  );
});

it('sends no-argument actions as explicit JSON and preserves CSRF and native Origin', async () => {
  vi.stubEnv('VITE_API_ORIGIN', 'https://api.example.test');
  setCsrf('test-csrf');

  await apiSend(anyReply, '/auth/logout', { method: 'POST' });

  expect(native.request).toHaveBeenLastCalledWith(
    expect.objectContaining({
      method: 'POST',
      data: {},
      headers: {
        Origin: 'capacitor://localhost',
        'x-speely-client': 'ios/0.0.0',
        'Content-Type': 'application/json',
        'x-csrf-token': 'test-csrf',
      },
    }),
  );
});

it.each(['ios', 'android'])(
  'bounds Jev wait and discards a cancelled native %s reply',
  async platform => {
    vi.stubEnv('VITE_API_ORIGIN', 'https://api.example.test');
    native.platform = platform;

    const controller = new AbortController();

    native.request.mockImplementationOnce(async () => {
      controller.abort();
      return { status: 200, data: { model: 'jev-1.13.0', categories: [] } };
    });

    await expect(
      apiSend(anyReply, '/categories/suggest', {
        method: 'POST',
        body: { merchants: ['합성택시'] },
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(native.request).toHaveBeenLastCalledWith(
      expect.objectContaining({ connectTimeout: 30000 }),
    );
  },
);

it.each(['ios', 'android'])(
  'turns a non-JSON native %s proxy page into an uncertain client error',
  async platform => {
    vi.stubEnv('VITE_API_ORIGIN', 'https://api.example.test');
    native.platform = platform;

    native.request.mockResolvedValueOnce({
      status: 502,
      data: '<html><body>Bad Gateway</body></html>',
    });
    const failure = await apiSend(anyReply, '/groups/example/transactions', {
      method: 'POST',
      body: { transactions: [] },
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApiClientError);
    expect(failure).toMatchObject({
      status: 502,
      details: { status: 502 },
      message: expect.stringContaining('서버 응답을 읽지 못했어요'),
    });
  },
);

it.each(['ios', 'android'])(
  'turns a native %s 200 reply that breaks its contract into an uncertain 502 with the trace reference',
  async platform => {
    vi.stubEnv('VITE_API_ORIGIN', 'https://api.example.test');
    native.platform = platform;
    native.request.mockResolvedValueOnce({
      status: 200,
      data: { saved: 'yes' },
      headers: { 'X-Trace-Id': '4bf92f3577b34da6a3ce929d0e0e4736' },
    });

    const failure = await apiSend(
      z.object({ saved: z.literal(true) }),
      '/groups/example/transactions',
      { method: 'POST', body: { transactions: [] } },
    ).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApiClientError);
    expect(failure).toMatchObject({
      status: 502,
      message:
        '서버 응답을 확인하지 못했어요. 저장 요청이 처리됐는지는 아직 확인할 수 없어요. (오류 번호 4bf92f35)',
    });
  },
);

it('names the native shell and shows the server trace reference on a server failure', async () => {
  vi.stubEnv('VITE_API_ORIGIN', 'https://api.example.test');
  native.platform = 'android';
  native.request.mockResolvedValueOnce({
    status: 503,
    data: { error: 'Jev 조회를 완료하지 못했어요. 잠시 후 다시 시도하세요.' },
    headers: { 'X-Trace-Id': '0af7651916cd43dd8448eb211c80319c' },
  });

  await expect(
    apiSend(anyReply, '/groups/example/chat', { method: 'POST', body: { prompt: 'x' } }),
  ).rejects.toMatchObject({
    status: 503,
    message: 'Jev 조회를 완료하지 못했어요. 잠시 후 다시 시도하세요. (오류 번호 0af76519)',
  });
  expect(native.request).toHaveBeenLastCalledWith(
    expect.objectContaining({
      headers: expect.objectContaining({ 'x-speely-client': expect.stringMatching(/^android\//) }),
    }),
  );
});

it.each([
  { platform: 'android', transportMessage: 'Failed to connect to /127.0.0.1:4183' },
  { platform: 'ios', transportMessage: 'The request timed out.' },
])(
  'shows a fixed Korean message when the native $platform request cannot reach the server',
  async ({ platform, transportMessage }) => {
    vi.stubEnv('VITE_API_ORIGIN', 'https://api.example.test');
    native.platform = platform;
    native.request.mockRejectedValue(new Error(transportMessage));

    const readFailure = await apiGet(anyReply, '/me').catch((error: unknown) => error);
    const writeFailure = await apiSend(anyReply, '/groups/example/transactions', {
      method: 'POST',
      body: {
        transactions: [],
      },
    }).catch((error: unknown) => error);
    native.request.mockReset();

    expect(readFailure).toBeInstanceOf(ApiClientError);
    expect(readFailure).toMatchObject({
      status: 0,
      message: '서버에 연결하지 못했어요. 연결을 확인한 뒤 다시 시도하세요.',
    });
    expect(writeFailure).toMatchObject({
      status: 0,
      message: expect.stringContaining('저장 요청이 처리됐는지는 아직 확인할 수 없어요.'),
    });
    expect(String(writeFailure)).not.toContain(transportMessage);
  },
);

it('keeps a cancelled native request cancelled when its transport also fails', async () => {
  vi.stubEnv('VITE_API_ORIGIN', 'https://api.example.test');
  const controller = new AbortController();

  native.request.mockImplementationOnce(async () => {
    controller.abort();
    throw new Error('Failed to connect to /127.0.0.1:4183');
  });

  await expect(apiGet(anyReply, '/me', controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
});

it('never shows a native server body whose error is not text', async () => {
  vi.stubEnv('VITE_API_ORIGIN', 'https://api.example.test');
  native.request.mockResolvedValueOnce({ status: 404, data: { error: { code: 'missing' } } });

  await expect(apiGet(anyReply, '/groups/example/members')).rejects.toMatchObject({
    status: 404,
    message: '연결을 확인하고 다시 시도하세요.',
  });
});

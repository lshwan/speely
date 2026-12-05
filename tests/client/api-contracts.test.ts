import { afterEach, expect, test, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));

import { z } from 'zod';
import { api, apiGet, ApiClientError } from '../../app/api';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const respondWith = (body: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    ),
  );

const memberList = z.array(z.object({ id: z.string(), name: z.string() }));

test('returns a response that satisfies its contract', async () => {
  respondWith([{ id: 'owner', name: '가계부 주인', extra: 'ignored' }]);
  await expect(apiGet(memberList, '/groups/g/members')).resolves.toEqual([
    { id: 'owner', name: '가계부 주인' },
  ]);
});

test('rejects a response that breaks its contract with a client error instead of passing it to the UI', async () => {
  respondWith([{ id: 42 }]);
  const failure = await apiGet(memberList, '/groups/g/members').catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ApiClientError);
  expect((failure as ApiClientError).status).toBe(502);
  expect((failure as ApiClientError).message).toContain('서버 응답을 확인하지 못했어요');
});

const respondWithPage = (status: number) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response('<html><body>Bad Gateway</body></html>', {
          status,
          headers: { 'content-type': 'text/html' },
        }),
    ),
  );

test.each([502, 200])(
  'turns a non-JSON %i page into an uncertain client error with a Korean message',
  async status => {
    respondWithPage(status);
    const failure = await api('/groups/g/transactions', 'POST', { transactions: [] }).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(ApiClientError);
    expect(failure).toMatchObject({
      status: 502,
      details: { status },
      message:
        '서버 응답을 읽지 못했어요. 연결을 확인하고 다시 시도하세요. 저장 요청이 처리됐는지는 아직 확인할 수 없어요.',
    });
  },
);

test('keeps a proxy 400 page from reading as a definite refusal of a read', async () => {
  respondWithPage(400);
  await expect(api('/me')).rejects.toMatchObject({
    status: 502,
    message: '서버 응답을 읽지 못했어요. 연결을 확인하고 다시 시도하세요.',
  });
});

const respondWithError = (status: number, traceId?: string) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ error: '요청을 처리하지 못했습니다.' }), {
          status,
          headers: {
            'content-type': 'application/json',
            ...(traceId ? { 'x-trace-id': traceId } : {}),
          },
        }),
    ),
  );

test('adds the server trace reference to server failures so support can find the request', async () => {
  respondWithError(500, '4bf92f3577b34da6a3ce929d0e0e4736');
  await expect(api('/me')).rejects.toMatchObject({
    status: 500,
    message: '요청을 처리하지 못했습니다. (오류 번호 4bf92f35)',
  });
});

test('leaves refusals and responses without a trace id as the server wrote them', async () => {
  respondWithError(400, '4bf92f3577b34da6a3ce929d0e0e4736');
  await expect(api('/me')).rejects.toMatchObject({ message: '요청을 처리하지 못했습니다.' });
  respondWithError(503);
  await expect(api('/me')).rejects.toMatchObject({ message: '요청을 처리하지 못했습니다.' });
  respondWithError(500, '<script>');
  await expect(api('/me')).rejects.toMatchObject({ message: '요청을 처리하지 못했습니다.' });
});

test('names the web client and its version on every request', async () => {
  respondWith({ ok: true });
  await api('/me');
  const [, init] = vi.mocked(fetch).mock.calls[0];
  expect(new Headers(init?.headers).get('x-speely-client')).toMatch(/^web\/\d+\.\d+\.\d+/);
});

const failTransport = () =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new TypeError('Failed to fetch http://127.0.0.1:4183/api/me');
    }),
  );

const unreachable = '서버에 연결하지 못했어요. 연결을 확인한 뒤 다시 시도하세요.';
const uncertainSave = ' 저장 요청이 처리됐는지는 아직 확인할 수 없어요.';

test.each([
  { path: '/me', method: 'GET', message: unreachable },
  { path: '/groups/g/chat', method: 'POST', message: unreachable },
  { path: '/extraction/read', method: 'POST', message: unreachable },
  { path: '/groups/g/transactions', method: 'POST', message: unreachable + uncertainSave },
  { path: '/groups/g/dashboards/d', method: 'PUT', message: unreachable + uncertainSave },
])(
  'a $method $path that cannot reach the server says only what the request could have changed',
  async ({ path, method, message }) => {
    failTransport();
    await expect(api(path, method, method === 'GET' ? undefined : {})).rejects.toMatchObject({
      status: 0,
      message,
    });
  },
);

test('a device that knows it is offline says so instead of blaming the server', async () => {
  failTransport();
  vi.stubGlobal('navigator', { onLine: false });
  await expect(api('/me')).rejects.toMatchObject({
    status: 0,
    message: '인터넷에 연결되어 있지 않아요. 연결을 확인한 뒤 다시 시도하세요.',
  });
});

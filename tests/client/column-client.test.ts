import { beforeEach, expect, test, vi } from 'vitest';

const mock = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock('../../app/api', async () =>
  (await import('./stubbed-api')).stubbedApi((...request) => mock.api(...request)),
);

import { suggestColumnsWithJev } from '../../app/model/column-client';

beforeEach(() => vi.resetAllMocks());

test('sends redacted header labels only and re-checks the mapping against the originals', async () => {
  mock.api.mockResolvedValueOnce({
    model: 'jev-1.14.0',
    mapping: { merchantColumn: 1, amountColumn: 2, dateColumn: 0 },
  });
  expect(await suggestColumnsWithJev(['가맹점 010-1234-5678', '금액'])).toEqual({
    merchantColumn: 1,
    amountColumn: 2,
    dateColumn: 0,
  });
  expect(mock.api.mock.calls[0].slice(0, 3)).toEqual([
    '/extraction/columns',
    'POST',
    { headers: ['가맹점 [전화번호]', '금액'] },
  ]);
});

test('refuses a mapping that is ambiguous on the original labels', async () => {
  mock.api.mockResolvedValueOnce({
    model: 'jev-1.14.0',
    mapping: { merchantColumn: 1, amountColumn: 2, dateColumn: 0 },
  });
  await expect(
    suggestColumnsWithJev(['가게 010-1111-2222', '금액', '가게 010-1111-2222']),
  ).rejects.toThrow('열 제안을 확인하지 못했어요');
});

test('passes a null suggestion through and refuses oversized input without a request', async () => {
  mock.api.mockResolvedValueOnce({ model: 'jev-1.14.0', mapping: null });
  expect(await suggestColumnsWithJev(['메모'])).toBeNull();

  mock.api.mockClear();
  await expect(suggestColumnsWithJev(Array(65).fill('열'))).rejects.toThrow('열이 너무 많아요');
  await expect(suggestColumnsWithJev(['x'.repeat(101)])).rejects.toThrow('너무 길어요');
  expect(mock.api).not.toHaveBeenCalled();
});

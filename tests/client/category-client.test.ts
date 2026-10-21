import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const mock = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock('../../app/api', () => ({ api: mock.api }));

import {
  classifyExtractedRows,
  suggestMerchantCategories,
  tableCategoryDiagnostics,
  cancelCategoryRequests,
} from '../../app/model/category-client';

const response = (categories: string[]) => ({
  model: 'jev-1.13.0',
  categories: categories.map(category => ({ category, confidence: 0.99 })),
});

beforeEach(() => {
  vi.resetAllMocks();

  vi.spyOn(AbortSignal, 'any').mockImplementation(() => {
    throw new Error('AbortSignal.any unavailable');
  });
});

afterEach(() => vi.restoreAllMocks());

test('deduplicates merchants then restores order and sends no other transaction data', async () => {
  mock.api.mockResolvedValue(response(['카페', '교통']));
  expect(await suggestMerchantCategories(['산책 커피숍', '시내버스 운임', '산책 커피숍'])).toEqual([
    { category: '카페' },
    { category: '교통' },
    { category: '카페' },
  ]);
  expect(mock.api.mock.calls[0].slice(0, 3)).toEqual([
    '/categories/suggest',
    'POST',
    { merchants: ['산책 커피숍', '시내버스 운임'] },
  ]);
  expect(tableCategoryDiagnostics).toMatchObject({ completed: true, uniqueMerchants: 2 });
});

test('strips identifiers from merchants before sending and maps categories back to the original rows', async () => {
  mock.api.mockResolvedValue(response(['기타', '카페']));

  expect(await suggestMerchantCategories(['김합성 010-1234-5678', '산책 커피숍'])).toEqual([
    { category: '기타' },
    { category: '카페' },
  ]);
  expect(mock.api.mock.calls[0][2]).toEqual({ merchants: ['김합성 [전화번호]', '산책 커피숍'] });
});

test('invalid, incomplete or over-specified response rejects entire suggestion and allows retry', async () => {
  const withExtraFields = {
    ...response(['카페', '카페']),
    categories: [
      { category: '카페', confidence: 0.99, amount: 1, confirmed: true },
      { category: '카페', confidence: 0.99 },
    ],
  };

  for (const output of [response(['카페', '허구']), response(['카페']), withExtraFields]) {
    mock.api.mockResolvedValueOnce(output);
    await expect(suggestMerchantCategories(['first', 'second'])).rejects.toThrow();
    expect(tableCategoryDiagnostics.completed).toBe(false);
  }

  mock.api.mockResolvedValueOnce(response(['기타']));
  expect(await suggestMerchantCategories(['next'])).toEqual([{ category: '기타' }]);
});

test('abort and account release discard late native HTTP results', async () => {
  for (const release of [false, true]) {
    const controller = new AbortController();

    mock.api.mockImplementationOnce(async () => {
      if (release) cancelCategoryRequests();
      else controller.abort();

      return response(['기타']);
    });

    await expect(
      suggestMerchantCategories(['first'], undefined, controller.signal),
    ).rejects.toThrow('중지');
    expect(tableCategoryDiagnostics.completed).toBe(false);
  }
});

test('chunks at ten, stops on failure, and never returns partial categories', async () => {
  mock.api
    .mockResolvedValueOnce(response(Array(10).fill('기타')))
    .mockRejectedValueOnce(new Error('offline'));
  await expect(
    suggestMerchantCategories(Array.from({ length: 25 }, (_, i) => `가게${i}`)),
  ).rejects.toThrow('offline');

  expect(mock.api).toHaveBeenCalledTimes(2);
  expect(tableCategoryDiagnostics.completed).toBe(false);
});

test('puts each suggestion on the rows of its own merchant, wherever rows without one sit', async () => {
  mock.api.mockResolvedValue(response(['카페', '식비']));
  const rows = [
    { clientId: 'a', merchant: null },
    { clientId: 'b', merchant: '산책 커피숍' },
    { clientId: 'c', merchant: '  ' },
    { clientId: 'd', merchant: '합성 김밥' },
    { clientId: 'e', merchant: '산책 커피숍' },
  ];

  expect(await classifyExtractedRows(rows)).toEqual([
    { clientId: 'a', merchant: null, category: '기타' },
    { clientId: 'b', merchant: '산책 커피숍', category: '카페' },
    { clientId: 'c', merchant: '  ', category: '기타' },
    { clientId: 'd', merchant: '합성 김밥', category: '식비' },
    { clientId: 'e', merchant: '산책 커피숍', category: '카페' },
  ]);
  expect(mock.api.mock.calls[0][2]).toEqual({ merchants: ['산책 커피숍', '합성 김밥'] });
});

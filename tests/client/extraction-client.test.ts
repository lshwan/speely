import { beforeEach, expect, test, vi } from 'vitest';

const mock = vi.hoisted(() => ({ api: vi.fn() }));

vi.mock('../../app/api', async () =>
  (await import('./stubbed-api')).stubbedApi((...request) => mock.api(...request)),
);

import { extractWithJev } from '../../app/model/extraction-client';
import { ExtractionSectionError } from '../../domain/extraction/extraction-batch';

const row = (merchant: string, amount: number, amountText: string) => ({
  issuer: null,
  merchant,
  amount,
  currency: 'KRW',
  date: '2026-10-18',
  time: null,
  kind: 'purchase',
  installments: 1,
  category: '기타',
  evidence: {
    issuer: null,
    merchant,
    amount: amountText,
    date: '2026-10-18',
    time: null,
    kind: '승인',
  },
  issues: [],
});

beforeEach(() => vi.resetAllMocks());

test('sends each section redacted, in order, and re-checks rows against the original text', async () => {
  mock.api
    .mockResolvedValueOnce({
      model: 'jev-1.14.0',
      transactions: [row('가나다커피', 6800, '6,800원')],
    })
    .mockResolvedValueOnce({
      model: 'jev-1.15.0',
      transactions: [row('사과택시', 9999, '9,999원')],
    });

  const progress: string[] = [];
  const rows = await extractWithJev(
    '승인 6,800원 2026-10-18 가나다커피 010-1234-5678\n\n승인 12,000원 2026-10-18 사과택시',
    message => progress.push(message),
  );

  expect(mock.api.mock.calls.map(call => call.slice(0, 3))).toEqual([
    ['/extraction/read', 'POST', { text: '승인 6,800원 2026-10-18 가나다커피 [전화번호]' }],
    ['/extraction/read', 'POST', { text: '승인 12,000원 2026-10-18 사과택시' }],
  ]);

  expect(rows.map(value => [value.merchant, value.amount, value.sectionIndex])).toEqual([
    ['가나다커피', 6800, 1],
    ['사과택시', null, 2],
  ]);
  expect(rows[1].issues).toContain('amount:unsupported');
  expect(progress).toEqual([
    '원문 1/2묶음을 Jev로 읽고 있어요.',
    '원문 2/2묶음을 Jev로 읽고 있어요.',
  ]);
});

test('a failed or empty section names its position and keeps nothing', async () => {
  mock.api.mockRejectedValueOnce(new Error('Jev로 내역을 읽지 못했어요. 원문은 유지됩니다.'));
  await expect(extractWithJev('승인 6,800원 가나다커피')).rejects.toBeInstanceOf(
    ExtractionSectionError,
  );

  mock.api.mockResolvedValueOnce({ model: 'jev-1.14.0', transactions: [] });
  await expect(extractWithJev('현대카드 청구대금 안내')).rejects.toThrow(
    '결제 내역을 찾지 못했어요',
  );

  mock.api.mockResolvedValueOnce({
    model: 'jev-1.14.0',
    transactions: [{ ...row('가나다커피', 6800, '6,800원'), rawText: 'x' }],
  });
  await expect(extractWithJev('승인 6,800원 가나다커피')).rejects.toBeInstanceOf(
    ExtractionSectionError,
  );
});

test('refuses empty or oversized input without a request', async () => {
  await expect(extractWithJev('  ')).rejects.toThrow('1~12,000자');
  await expect(extractWithJev('x'.repeat(12001))).rejects.toThrow('1~12,000자');
  expect(mock.api).not.toHaveBeenCalled();
});

test('a section padded past the request limit by folded blank lines is sent trimmed', async () => {
  mock.api.mockResolvedValue({
    model: 'jev-1.14.0',
    transactions: [row('가나다커피', 6800, '6,800원')],
  });
  const paragraph = `승인 6,800원 2026-10-18 가나다커피 ${'가'.repeat(570)}`.slice(0, 599);
  await extractWithJev(`${paragraph}\n\n\n승인 6,800원 2026-10-18 가나다커피`);
  for (const call of mock.api.mock.calls) expect(call[2].text.length).toBeLessThanOrEqual(600);
});

test('drops rows without any picked merchant, amount, date or time', async () => {
  const header = {
    ...row('가나다커피', 6800, '6,800원'),
    merchant: null,
    amount: null,
    date: null,
    kind: null,
    evidence: { issuer: null, merchant: null, amount: null, date: null, time: null, kind: null },
  };
  mock.api.mockResolvedValueOnce({
    model: 'jev-1.14.0',
    transactions: [header, row('가나다커피', 6800, '6,800원'), header],
  });

  const rows = await extractWithJev('[Web발신]\n승인 6,800원 2026-10-18 가나다커피\n[Web발신]');

  expect(rows.map(value => [value.merchant, value.amount])).toEqual([['가나다커피', 6800]]);
});

test('dates a month-day notification by the Seoul day it is read and marks a repeated line', async () => {
  const line = '[Web발신] 삼성카드 승인 홍*동 12,500원 일시불 12/04 12:34 행복식당';
  const monthDay = {
    ...row('행복식당', 12500, '12,500원'),
    date: null,
    evidence: { ...row('행복식당', 12500, '12,500원').evidence, date: '12/04' },
  };
  mock.api.mockResolvedValueOnce({ model: 'jev-1.14.0', transactions: [monthDay, monthDay] });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-02T16:00:00Z'));

  try {
    const rows = await extractWithJev(`${line}\n${line}`);

    expect(
      rows.map(value => [
        value.date,
        value.issues.filter(issue => issue.startsWith('date:') || issue.startsWith('source:')),
      ]),
    ).toEqual([
      ['2026-12-04', ['date:year-inferred']],
      ['2026-12-04', ['date:year-inferred', 'source:repeated']],
    ]);
  } finally {
    vi.useRealTimers();
  }
});

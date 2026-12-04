import { describe, expect, it } from 'vitest';
import {
  dashboardSchema,
  dateSchema,
  querySchema,
  transactionInputSchema,
  type Transaction,
} from '../../domain/contracts';
import { bounds, matchRuleTarget, summarize, withPeriod } from '../../domain/ledger';
import {
  parseExtraction,
  validateEvidence,
  prepareExtractionReview,
  redactIdentifiers,
} from '../../domain/extraction/extraction';

const purchase: Transaction = {
  id: '2f31e4d6-8d39-4a62-b040-bb593e7276c3',
  clientId: '2f31e4d6-8d39-4a62-b040-bb593e7276c3',
  ownerId: '2f31e4d6-8d39-4a62-b040-bb593e7276c3',
  groupId: '2f31e4d6-8d39-4a62-b040-bb593e7276c3',
  merchant: '테스트 가맹점',
  issuer: '삼성',
  amount: 10000,
  currency: 'KRW',
  date: '2026-09-08',
  time: '12:00',
  kind: 'purchase',
  installments: 3,
  category: '식비',
  classification: 'suggested',
  source: 'manual',
  sourceKey: null,
  refundOf: null,
  revision: 1,
  createdAt: '2026-09-08T03:00:00Z',
};

describe('ledger invariants', () => {
  it('counts installment purchase once and partial refund negatively', () => {
    expect(summarize([purchase, { ...purchase, kind: 'refund', amount: 3000 }]).total).toBe(7000);
  });

  it('uses Seoul month boundaries and previous year correctly', () => {
    const query = { period: 'this-month' as const, category: null, ownerId: null, merchant: null };
    expect(bounds(query, new Date('2025-12-31T16:00:00Z'))).toEqual(['2026-01-01', '2026-01-31']);
    expect(bounds({ ...query, period: 'last-month' }, new Date('2025-12-31T16:00:00Z'))).toEqual([
      '2025-12-01',
      '2025-12-31',
    ]);
  });

  it('rejects impossible dates and unknown payload fields', () => {
    expect(dateSchema.safeParse('2026-02-30').success).toBe(false);
    expect(dateSchema.safeParse('2024-02-29').success).toBe(true);
    expect(transactionInputSchema.safeParse({ ...purchase, rawSms: 'secret' }).success).toBe(false);
  });

  it('does not auto-confirm conflicts or guess missing time', () => {
    const rule = {
      merchantContains: '테스트',
      maxAmount: null,
      startHour: 11,
      endHour: 14,
      category: '식비' as const,
    };
    expect(matchRuleTarget(purchase, [rule])).toEqual({ category: '식비', groupCategoryId: null });
    expect(matchRuleTarget({ ...purchase, time: null }, [rule])).toBe(null);
    expect(matchRuleTarget(purchase, [rule, { ...rule, category: '쇼핑' }])).toBe(null);
  });
});

describe('ledger query period', () => {
  const filters = { ownerId: null, category: null, merchant: null };

  it('refuses a custom period without both dates or with them reversed', () => {
    expect(querySchema.safeParse({ ...filters, period: 'custom' }).success).toBe(false);
    expect(
      querySchema.safeParse({ ...filters, period: 'custom', from: '2026-09-01' }).success,
    ).toBe(false);
    expect(
      querySchema.safeParse({ ...filters, period: 'custom', from: '2026-09-30', to: '2026-09-01' })
        .success,
    ).toBe(false);
  });

  it('keeps the dates of a custom period', () => {
    const custom = { ...filters, period: 'custom', from: '2026-09-01', to: '2026-09-30' };
    expect(querySchema.parse(custom)).toEqual(custom);
  });

  it('parses a stored relative period that kept dates, and drops them', () => {
    const stored = {
      version: 1,
      title: '이번 달',
      theme: 'paper',
      font: 'sans',
      widgets: [
        {
          id: '2f31e4d6-8d39-4a62-b040-bb593e7276c3',
          kind: 'total',
          title: '합계',
          query: { ...filters, period: 'this-month', from: '2026-09-01', to: '2026-09-30' },
          width: 'full',
          color: '#ffffff',
          rotation: 0,
          content: '',
          budget: null,
        },
      ],
    };
    const query = dashboardSchema.parse(stored).widgets[0].query;
    expect(JSON.parse(JSON.stringify(query))).toEqual({ ...filters, period: 'this-month' });
  });

  it('switches periods: a relative period carries no dates, custom starts on today', () => {
    const custom = withPeriod({ ...filters, period: 'this-month' }, 'custom', '2026-09-08');
    expect(custom).toMatchObject({ period: 'custom', from: '2026-09-08', to: '2026-09-08' });
    expect(withPeriod(custom, 'custom', '2026-10-01')).toEqual(custom);
    expect(querySchema.parse(withPeriod(custom, 'all', '2026-09-08'))).toEqual({
      ...filters,
      period: 'all',
    });
  });
});

describe('untrusted AI output', () => {
  it('rejects arbitrary HTML/code widget kinds', () => {
    expect(
      dashboardSchema.safeParse({
        version: 1,
        title: 'test',
        theme: 'paper',
        font: 'sans',
        widgets: [{ kind: 'html', content: '<script>alert(1)</script>' }],
      }).success,
    ).toBe(false);
  });

  it('requires source evidence for model-invented money and dates', () => {
    const row = parseExtraction(
      JSON.stringify({
        transactions: [
          {
            issuer: '삼성',
            merchant: '카페',
            amount: 50000,
            currency: 'KRW',
            date: '2026-09-08',
            time: '12:00',
            kind: 'purchase',
            installments: 1,
            category: '카페',
            evidence: {
              issuer: '삼성',
              merchant: '카페',
              amount: '5,000원',
              date: '09/08',
              time: '12:00',
              kind: '승인',
            },
          },
        ],
      }),
    ).transactions[0];

    expect(validateEvidence(row, '삼성 승인 5,000원 카페 09/08 12:00')).toEqual(
      expect.arrayContaining(['amount:mismatch', 'date:mismatch']),
    );
  });

  it('does not parse instructions as a successful transaction response', () => {
    expect(() => parseExtraction('{"transactions":[],"execute":"DROP TABLE users"}')).toThrow();
  });

  it('removes unsupported dates and reversed refund guesses before user review', () => {
    const row = parseExtraction(
      JSON.stringify({
        transactions: [
          {
            issuer: '삼성카드',
            merchant: '식당',
            amount: 3000,
            currency: 'KRW',
            date: '2026-09-09',
            time: '10:00',
            kind: 'purchase',
            installments: 1,
            category: '식비',
            evidence: {
              issuer: '삼성카드',
              merchant: '식당',
              amount: '3,000원',
              date: '2026-09-09',
              time: '10:00',
              kind: '부분취소',
            },
          },
        ],
      }),
    ).transactions[0];

    const review = prepareExtractionReview(
      row,
      '삼성카드 부분취소 3,000원 KRW 식당 09/09 10:00 일시불',
    );

    expect(review.kind).toBeNull();
    expect(review.date).toBeNull();
    expect(review.amount).toBe(3000);

    expect(review.issues).toContain('kind:mismatch');
  });
});

it('trims only boundary formatting for review and still rejects invented source facts', () => {
  const raw = '하나카드 승인 4,500원 KRW 작은 숲 카페 2026-09-08 12:00 일시불';

  const row = parseExtraction(
    JSON.stringify({
      transactions: [
        {
          issuer: ' 하나카드 ',
          merchant: ' 작은 숲 카페 ',
          amount: 4500,
          currency: ' KRW ',
          date: '2026-09-08',
          time: '12:00',
          kind: 'purchase',
          installments: 1,
          category: '카페',
          evidence: {
            issuer: ' 하나카드 ',
            merchant: ' 작은 숲 카페 ',
            amount: ' 4,500원 ',
            date: ' 2026-09-08 ',
            time: ' 12:00 ',
            kind: ' 승인 ',
          },
        },
      ],
    }),
  ).transactions[0];

  const review = prepareExtractionReview(row, raw);

  expect(review.issues).toEqual([]);
  expect(review.issuer).toBe('하나카드');
  expect(review.merchant).toBe('작은 숲 카페');

  expect(row.issuer).toBe(' 하나카드 ');
  expect(row.evidence.issuer).toBe(' 하나카드 ');

  expect(validateEvidence(row, raw)).toContain('issuer:unsupported'); // Raw-model quality score stays strict.

  const invented = prepareExtractionReview(
    {
      ...row,
      issuer: ' 한국카드 ',
      date: '2025-09-08',
      evidence: { ...row.evidence, issuer: ' 한국카드 ', date: ' 2025-09-08 ' },
    },
    raw,
  );

  expect(invented.issuer).toBeNull();
  expect(invented.date).toBeNull();
});

it.each([
  ['12.50원', 12],
  ['12.50원', 50],
  ['1,234.50원', 1234],
  ['5,,000원', 5000],
])('does not accept a fragment or malformed amount as evidence: %s', (amountEvidence, guess) => {
  const raw = `삼성카드 승인 ${amountEvidence} 카페 2026-09-08 12:00`;

  const row = parseExtraction(
    JSON.stringify({
      transactions: [
        {
          issuer: '삼성카드',
          merchant: '카페',
          amount: guess,
          currency: 'KRW',
          date: '2026-09-08',
          time: '12:00',
          kind: 'purchase',
          installments: 1,
          category: '카페',
          evidence: {
            issuer: '삼성카드',
            merchant: '카페',
            amount: amountEvidence,
            date: '2026-09-08',
            time: '12:00',
            kind: '승인',
          },
        },
      ],
    }),
  ).transactions[0];

  const review = prepareExtractionReview(row, raw);

  expect(review.amount).toBeNull();
  expect(review.issues).toContain('amount:mismatch');
});

it.each([
  ['12.50円', '12', 12, null],
  ['12.50円', '50', 50, null],
  ['12.50원', '12', 12, null],
  ['12500원', '500원', 500, null],
  ['5,,500원', '500원', 500, null],
  ['500원 / 1,500원', '500원', 500, null],
  ['1,500원 / 500원', '500원', 500, null],
  ['500원 / 500원', '500원', 500, 500],
  ['1,250.00원', '1,250.00원', 1250, 1250],
])(
  'checks amount evidence against complete source tokens: %s / %s',
  (source, evidence, guess, expected) => {
    const raw = `삼성카드 승인 ${source} 카페 2026-09-08 12:00`;

    const row = parseExtraction(
      JSON.stringify({
        transactions: [
          {
            issuer: '삼성카드',
            merchant: '카페',
            amount: guess,
            currency: 'KRW',
            date: '2026-09-08',
            time: '12:00',
            kind: 'purchase',
            installments: 1,
            category: '카페',
            evidence: {
              issuer: '삼성카드',
              merchant: '카페',
              amount: evidence,
              date: '2026-09-08',
              time: '12:00',
              kind: '승인',
            },
          },
        ],
      }),
    ).transactions[0];

    expect(prepareExtractionReview(row, raw).amount).toBe(expected);
  },
);

describe('redactIdentifiers', () => {
  it('replaces hyphenated bank account numbers and keeps dates, amounts and short numbers', () => {
    expect(
      redactIdentifiers(
        '입금 110-482-917365, 1002-123-456789, 123456-78-901234, 352-1234-5678-93 · 2026-10-21 12,800원 1588-1234',
      ),
    ).toBe('입금 [계좌번호], [계좌번호], [계좌번호], [계좌번호] · 2026-10-21 12,800원 1588-1234');
  });

  it('hides ten-digit landlines and business numbers under the account label', () => {
    expect(redactIdentifiers('02-1234-5678 031-123-4567 123-45-67890 02-123-4567')).toBe(
      '[계좌번호] [계좌번호] [계좌번호] 02-123-4567',
    );
  });

  it('still names phone, resident, card and email identifiers before account numbers', () => {
    expect(
      redactIdentifiers(
        '010-2345-6789 900101-1234567 5412-7512-3412-3456 synthetic.holder@example.test',
      ),
    ).toBe('[전화번호] [식별번호] [카드번호] [이메일]');
  });
});

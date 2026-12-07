import { describe, expect, it } from 'vitest';
import {
  dashboardSchema,
  savedDashboardSchema,
  type Transaction,
  type Widget,
} from '../../domain/contracts';
import { ledgerShares } from '../../domain/ledger';
import { template } from '../../domain/templates';
import {
  dailyFigures,
  groupFigures,
  receiptFigures,
  widgetDefinition,
  widgetDefinitionDefaults,
  widgetScopeLabel,
} from '../../domain/widget-figures';

const ledgerId = '6f0d3a52-6c55-4b55-9a0e-0f5d1b7f3a10';
const wifeId = '0b8c51a4-9c6e-4d55-a0f1-6a9fbc2e1d01';
const snackCategoryId = '9a3c51a4-9c6e-4d55-a0f1-6a9fbc2e1d02';

function purchase(index: number, overrides: Partial<Transaction>): Transaction {
  const id = `2f31e4d6-8d39-4a62-b040-${String(index).padStart(12, '0')}`;
  return {
    id,
    clientId: id,
    ownerId: wifeId,
    groupId: ledgerId,
    merchant: `가게${index}`,
    issuer: '삼성',
    amount: 1000,
    currency: 'KRW',
    date: '2026-12-01',
    time: null,
    kind: 'purchase',
    installments: 1,
    category: '식비',
    classification: 'confirmed',
    source: 'manual',
    sourceKey: null,
    refundOf: null,
    revision: 1,
    createdAt: `2026-12-01T00:00:${String(index).padStart(2, '0')}Z`,
    hidden: false,
    ...overrides,
  };
}

const names = {
  members: [{ id: wifeId, name: '지은' }],
  groupCategories: [
    {
      id: snackCategoryId,
      name: '아이 간식',
      baseCategory: '식비' as const,
      archived: false,
      revision: 1,
    },
  ],
};

const filters = { ownerId: null, category: null, merchant: null };

describe('widget definition', () => {
  it('reads a dashboard saved before measure and receipt fields existed, with the old figures', () => {
    const previous = template('paper');
    const stored = JSON.parse(JSON.stringify(previous));
    for (const widget of stored.widgets) {
      expect(widget).not.toHaveProperty('measure');
      expect(widget).not.toHaveProperty('rowLimit');
      expect(widget).not.toHaveProperty('totalScope');
    }

    const saved = savedDashboardSchema.parse({ id: 'd1', revision: 3, document: stored });
    const receipt = saved.document.widgets.find(widget => widget.kind === 'receipt');
    expect(receipt && widgetDefinition(receipt)).toEqual({
      measure: 'sum',
      rowLimit: 8,
      totalScope: 'period',
    });
    expect(JSON.stringify(dashboardSchema.parse(stored))).toBe(JSON.stringify(previous));
  });

  it('accepts only whole row limits from 1 to 20 and the listed measures', () => {
    const [widget] = template('paper').widgets;
    const withFields = (fields: Record<string, unknown>) =>
      dashboardSchema.safeParse({ ...template('paper'), widgets: [{ ...widget, ...fields }] })
        .success;

    expect(withFields({ rowLimit: 1, totalScope: 'listed', measure: 'count' })).toBe(true);
    expect(withFields({ rowLimit: 20 })).toBe(true);
    expect(withFields({ rowLimit: 0 })).toBe(false);
    expect(withFields({ rowLimit: 21 })).toBe(false);
    expect(withFields({ rowLimit: 2.5 })).toBe(false);
    expect(withFields({ measure: 'average' })).toBe(false);
    expect(withFields({ totalScope: 'month' })).toBe(false);
  });

  it('keeps an explicit definition over the defaults', () => {
    expect(widgetDefinition({ measure: 'count', rowLimit: 3, totalScope: 'listed' })).toEqual({
      measure: 'count',
      rowLimit: 3,
      totalScope: 'listed',
    });
    expect(widgetDefinition({})).toEqual(widgetDefinitionDefaults);
  });
});

describe('widget scope label', () => {
  it('names the period and every filter the query applies', () => {
    expect(widgetScopeLabel({ ...filters, period: 'this-month' }, names, '2026-12-07')).toBe(
      '이번 달',
    );
    expect(
      widgetScopeLabel(
        {
          ...filters,
          period: 'last-month',
          category: '식비',
          groupCategoryId: snackCategoryId,
          merchant: '편의점',
          consumerId: wifeId,
        },
        names,
        '2026-12-07',
      ),
    ).toBe("지난달 · 아이 간식 · '편의점' 포함 · 지은 소비");
    expect(
      widgetScopeLabel(
        { ...filters, period: 'this-month', category: '식비', groupCategoryId: wifeId },
        names,
        '2026-12-07',
      ),
    ).toBe('이번 달 · 공유 분류');
    expect(
      widgetScopeLabel(
        { ...filters, period: 'custom', from: '2026-11-03', to: '2026-12-07', ownerId: wifeId },
        names,
        '2026-12-07',
      ),
    ).toBe('11월 3일~12월 7일 · 지은 기록');
    expect(
      widgetScopeLabel(
        { ...filters, period: 'custom', from: '2025-11-03', to: '2025-12-07' },
        names,
        '2026-12-07',
      ),
    ).toBe('2025-11-03~2025-12-07');
    expect(
      widgetScopeLabel(
        { ...filters, period: 'custom', from: '2025-12-30', to: '2026-01-02' },
        names,
        '2026-01-05',
      ),
    ).toBe('2025-12-30~1월 2일');
  });
});

describe('receipt figures', () => {
  const rows = Array.from({ length: 10 }, (_, index) =>
    purchase(index + 1, {
      amount: (index + 1) * 1000,
      date: `2026-12-${String(index + 1).padStart(2, '0')}`,
    }),
  );
  const shares = ledgerShares(rows);

  it('lists the newest rows up to the limit and sums the whole period when told to', () => {
    const receipt = receiptFigures(shares, { ...widgetDefinitionDefaults, totalScope: 'period' });

    expect(receipt.lines.map(line => line.transaction.merchant)).toEqual([
      '가게10',
      '가게9',
      '가게8',
      '가게7',
      '가게6',
      '가게5',
      '가게4',
      '가게3',
    ]);
    expect(receipt.totalWon).toBe(55000);
    expect(receipt.totalLabel).toBe('기간 전체 10건 합계');
  });

  it('sums exactly the listed rows when told to, and says how many', () => {
    const receipt = receiptFigures(shares, {
      ...widgetDefinitionDefaults,
      rowLimit: 3,
      totalScope: 'listed',
    });

    expect(receipt.lines).toHaveLength(3);
    expect(receipt.totalWon).toBe(10000 + 9000 + 8000);
    expect(receipt.totalLabel).toBe('위 3줄 합계');
  });

  it('breaks same-day ties by the newest record so the listed rows are stable', () => {
    const sameDay = ledgerShares([
      purchase(1, { createdAt: '2026-12-01T00:00:01Z' }),
      purchase(2, { createdAt: '2026-12-01T00:00:03Z' }),
      purchase(3, { createdAt: '2026-12-01T00:00:02Z' }),
    ]);
    const receipt = receiptFigures(sameDay, { ...widgetDefinitionDefaults, rowLimit: 2 });

    expect(receipt.lines.map(line => line.transaction.merchant)).toEqual(['가게2', '가게3']);
  });

  it('subtracts a refund from the listed sum', () => {
    const refund = purchase(11, { kind: 'refund', amount: 4000, date: '2026-12-11' });
    const receipt = receiptFigures(ledgerShares([...rows, refund]), {
      ...widgetDefinitionDefaults,
      rowLimit: 2,
      totalScope: 'listed',
    });

    expect(receipt.totalWon).toBe(-4000 + 10000);
  });
});

describe('measured figures', () => {
  const rows = [
    purchase(1, { amount: 3000, category: '카페', date: '2026-12-02' }),
    purchase(2, { amount: 2000, category: '카페', date: '2026-12-02' }),
    purchase(3, { amount: 9000, category: '식비', date: '2026-12-03' }),
  ];
  const shares = ledgerShares(rows);
  const byCategory = (measure: Widget['measure'] & string) =>
    groupFigures(shares, {
      measure,
      keyOf: share => share.transaction.category,
      labelOf: share => share.transaction.category,
    }).map(group => `${group.label}:${group.figure}`);

  it('groups by category as won sums or record counts, largest first', () => {
    expect(byCategory('sum')).toEqual(['식비:9000', '카페:5000']);
    expect(byCategory('count')).toEqual(['카페:2', '식비:1']);
  });

  it('measures each day as a won sum or a record count', () => {
    expect(dailyFigures(shares, 'sum')).toEqual({ '2026-12-02': 5000, '2026-12-03': 9000 });
    expect(dailyFigures(shares, 'count')).toEqual({ '2026-12-02': 2, '2026-12-03': 1 });
  });
});

import { describe, expect, it } from 'vitest';
import type { LedgerQuery, Transaction } from '../../domain/contracts';
import { installmentDate, splitIntoMonths } from '../../domain/installments';
import { ledgerShares, selectShares, summarize } from '../../domain/ledger';
import { cancelledInstallmentPurchase } from '../../domain/refund-link';

const purchase: Transaction = {
  id: '9a1f0c55-0d1e-4c43-9a51-3f4d2b6a8e01',
  clientId: '9a1f0c55-0d1e-4c43-9a51-3f4d2b6a8e01',
  ownerId: '3c7d9e21-5b4a-4f6e-8d2c-1a0b9e8f7d61',
  groupId: '5e2a8b47-1c3d-4e9f-a6b5-7d8c0e1f2a31',
  merchant: '할부 가구점',
  issuer: '시험카드',
  amount: 100_000,
  currency: 'KRW',
  date: '2026-10-15',
  time: '12:00',
  kind: 'purchase',
  installments: 3,
  category: '쇼핑',
  classification: 'confirmed',
  source: 'manual',
  sourceKey: null,
  refundOf: null,
  revision: 1,
  createdAt: '2026-10-15T03:00:00Z',
  hidden: false,
};

function refundOf(original: Transaction, amountWon: number, date: string): Transaction {
  return {
    ...original,
    id: `0b5c7e93-2f4a-4d1b-8c6e-${String(amountWon).padStart(12, '0')}`,
    clientId: `0b5c7e93-2f4a-4d1b-8c6e-${String(amountWon).padStart(12, '0')}`,
    kind: 'refund',
    amount: amountWon,
    date,
    installments: 1,
    refundOf: original.id,
  };
}

const thisMonth: LedgerQuery = {
  period: 'this-month',
  ownerId: null,
  category: null,
  merchant: null,
};

const allTime: LedgerQuery = { ...thisMonth, period: 'all' };

describe('splitIntoMonths', () => {
  it('keeps every won and puts the leftover in the first month', () => {
    expect(splitIntoMonths(100_000, 3)).toEqual([33_334, 33_333, 33_333]);
    expect(splitIntoMonths(10, 4)).toEqual([4, 2, 2, 2]);
    expect(splitIntoMonths(2, 3)).toEqual([2, 0, 0]);
    expect(splitIntoMonths(1_000_000_000, 7).reduce((sum, part) => sum + part, 0)).toBe(
      1_000_000_000,
    );
  });

  it('leaves a single month as the whole amount', () => {
    expect(splitIntoMonths(12_345, 1)).toEqual([12_345]);
  });
});

describe('installmentDate', () => {
  it('keeps the purchase day, or the last day of a shorter month', () => {
    expect(installmentDate('2026-01-31', 0)).toBe('2026-01-31');
    expect(installmentDate('2026-01-31', 1)).toBe('2026-02-28');
    expect(installmentDate('2027-12-31', 2)).toBe('2028-02-29');
  });

  it('crosses into the next year', () => {
    expect(installmentDate('2026-11-30', 1)).toBe('2026-12-30');
    expect(installmentDate('2026-11-30', 2)).toBe('2027-01-30');
  });
});

describe('installment statistics', () => {
  it('counts an installment purchase in each of its months, starting with the purchase month', () => {
    expect(summarize(ledgerShares([purchase])).byDay).toEqual({
      '2026-10-15': 33_334,
      '2026-11-15': 33_333,
      '2026-12-15': 33_333,
    });
  });

  it('counts a one-month purchase in full on its date', () => {
    const lumpSum = { ...purchase, installments: 1 };
    expect(ledgerShares([lumpSum])).toEqual([
      { transaction: lumpSum, date: '2026-10-15', amountWon: 100_000, installment: null },
    ]);
  });

  it('switches months at Seoul midnight', () => {
    const beforeMidnight = new Date('2026-11-30T14:59:59Z');
    const atMidnight = new Date('2026-11-30T15:00:00Z');

    expect(summarize(selectShares([purchase], thisMonth, beforeMidnight)).total).toBe(33_333);
    expect(selectShares([purchase], thisMonth, atMidnight)).toEqual([
      expect.objectContaining({ date: '2026-12-15', installment: { month: 3, months: 3 } }),
    ]);
    expect(
      selectShares([purchase], thisMonth, new Date('2026-12-31T15:00:00Z')).map(
        share => share.amountWon,
      ),
    ).toEqual([]);
  });

  it('carries a December purchase into the next year', () => {
    const december = { ...purchase, date: '2026-12-31', amount: 50_000, installments: 2 };
    const january = selectShares([december], thisMonth, new Date('2026-12-31T15:00:00Z'));
    expect(january.map(share => [share.date, share.amountWon])).toEqual([['2027-01-31', 25_000]]);
  });

  it('lowers each month of the purchase by a linked partial refund', () => {
    const refund = refundOf(purchase, 40_000, '2026-11-20');
    const stats = summarize(ledgerShares([purchase, refund]));

    expect(stats.byDay).toEqual({
      '2026-10-15': 20_000,
      '2026-11-15': 20_000,
      '2026-12-15': 20_000,
    });
    expect(stats.total).toBe(60_000);
    expect(stats.count).toBe(1);
  });

  it('leaves every month at zero after a full cancellation in parts', () => {
    const rows = [
      purchase,
      refundOf(purchase, 50_001, '2026-10-20'),
      refundOf(purchase, 49_999, '2026-12-01'),
    ];
    expect(ledgerShares(rows).map(share => share.amountWon)).toEqual([0, 0, 0]);
  });

  it('nets an unlinked full cancellation in the purchase month to zero in every month', () => {
    const purchaseOf300k = { ...purchase, amount: 300_000, date: '2026-12-06' };
    const cancellation = {
      ...refundOf(purchaseOf300k, 300_000, '2026-12-07'),
      refundOf: null,
      installments: 3,
    };
    const stats = summarize(ledgerShares([purchaseOf300k, cancellation]));

    expect(stats.byDay).toEqual({
      '2026-12-06': 100_000,
      '2026-12-07': -100_000,
      '2027-01-06': 100_000,
      '2027-01-07': -100_000,
      '2027-02-06': 100_000,
      '2027-02-07': -100_000,
    });
    expect(
      ['2026-12', '2027-01', '2027-02'].map(month =>
        Object.entries(stats.byDay)
          .filter(([date]) => date.startsWith(month))
          .reduce((sum, [, amountWon]) => sum + amountWon, 0),
      ),
    ).toEqual([0, 0, 0]);
  });

  it('spreads an unlinked partial refund over its own months, leftover first, sign kept', () => {
    const refund = { ...refundOf(purchase, 10, '2026-11-02'), refundOf: null, installments: 4 };
    expect(ledgerShares([refund]).map(share => [share.date, share.amountWon])).toEqual([
      ['2026-11-02', -4],
      ['2026-12-02', -2],
      ['2027-01-02', -2],
      ['2027-02-02', -2],
    ]);
  });

  it('counts an unlinked one-month refund in full on its own day', () => {
    const refund = { ...refundOf(purchase, 3000, '2026-11-02'), refundOf: null };
    expect(summarize(ledgerShares([purchase, refund])).byDay['2026-11-02']).toBe(-3000);
    expect(summarize(ledgerShares([purchase, refund])).total).toBe(97_000);
  });

  it('keeps a refund of a one-month purchase on its own day', () => {
    const lumpSum = { ...purchase, installments: 1 };
    const refund = refundOf(lumpSum, 3000, '2026-11-02');
    expect(summarize(ledgerShares([lumpSum, refund])).byDay).toEqual({
      '2026-10-15': 100_000,
      '2026-11-02': -3000,
    });
  });

  it('filters by the purchase, so a linked refund never counts apart from it', () => {
    const refund = { ...refundOf(purchase, 40_000, '2026-11-20'), merchant: '다른 이름' };
    const stats = summarize(selectShares([purchase, refund], { ...allTime, merchant: '다른' }));
    expect(stats.total).toBe(0);
    expect(stats.count).toBe(0);
  });
});

describe('a cancellation typed by hand', () => {
  const clue = { merchant: ' 할부 가구점 ', amountWon: 100_000, date: '2026-11-20' };

  /** The refund the 직접 기록 form saves by default: one month, linked to what it suggests. */
  function handTypedCancellation(rows: readonly Transaction[]): Transaction {
    return {
      ...refundOf(purchase, clue.amountWon, clue.date),
      refundOf: cancelledInstallmentPurchase(rows, clue)?.id ?? null,
    };
  }

  function monthTotals(rows: readonly Transaction[]): Record<string, number> {
    return Object.entries(summarize(ledgerShares(rows)).byDay).reduce<Record<string, number>>(
      (totals, [date, amountWon]) => {
        const month = date.slice(0, 7);
        return { ...totals, [month]: (totals[month] ?? 0) + amountWon };
      },
      {},
    );
  }

  it('links the instalment purchase it cancels, so every month nets to zero', () => {
    const rows = [purchase, handTypedCancellation([purchase])];
    expect(monthTotals(rows)).toEqual({ '2026-10': 0, '2026-11': 0, '2026-12': 0 });
  });

  it('would leave a negative month and phantom later spending without the link', () => {
    const unlinked = { ...handTypedCancellation([purchase]), refundOf: null };
    expect(monthTotals([purchase, unlinked])).toEqual({
      '2026-10': 33_334,
      '2026-11': -66_667,
      '2026-12': 33_333,
    });
  });

  it('suggests a purchase only while the refund fits what is left of it', () => {
    const earlierRefund = refundOf(purchase, 40_000, '2026-10-20');
    expect(cancelledInstallmentPurchase([purchase, earlierRefund], clue)).toBeUndefined();
    expect(
      cancelledInstallmentPurchase([purchase, earlierRefund], { ...clue, amountWon: 60_000 }),
    ).toBe(purchase);
    expect(cancelledInstallmentPurchase([purchase], { ...clue, amountWon: 0 })).toBe(purchase);
  });

  it('suggests nothing for another merchant, a later or one-month purchase, or two candidates', () => {
    const other = { ...purchase, id: '7d3e1a90-4b2c-4f8e-9a6d-2c1b0e9f8a72' };
    expect(
      cancelledInstallmentPurchase([purchase], { ...clue, merchant: '다른 가게' }),
    ).toBeUndefined();
    expect(
      cancelledInstallmentPurchase([purchase], { ...clue, date: '2026-10-14' }),
    ).toBeUndefined();
    expect(cancelledInstallmentPurchase([{ ...purchase, installments: 1 }], clue)).toBeUndefined();
    expect(cancelledInstallmentPurchase([purchase, other], clue)).toBeUndefined();
  });

  it('suggests nothing when a same-merchant one-month purchase could also take the refund', () => {
    const oneMonth = {
      ...purchase,
      id: '7d3e1a90-4b2c-4f8e-9a6d-2c1b0e9f8a73',
      amount: 20_000,
      date: '2026-11-05',
      installments: 1,
    };
    const smallClue = { ...clue, amountWon: 20_000, date: '2026-11-06' };
    expect(cancelledInstallmentPurchase([purchase, oneMonth], smallClue)).toBeUndefined();
  });
});

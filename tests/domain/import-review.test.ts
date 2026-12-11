import { expect, it } from 'vitest';
import { transactionInputSchema } from '../../domain/contracts';
import {
  previewRowProblems,
  previewTransactionCandidate,
  sheetBackStep,
  sumReviewedRows,
  type ReviewedRow,
} from '../../domain/import-review';

function reviewedRow(changes: Partial<ReviewedRow> = {}): ReviewedRow {
  return {
    merchant: '합성식당',
    issuer: '합성카드',
    amount: 12_500,
    currency: 'KRW',
    date: '2026-12-04',
    time: '12:34',
    kind: 'purchase',
    installments: 1,
    category: '식비',
    evidence: { issuer: null, merchant: null, amount: null, date: null, time: null, kind: null },
    clientId: crypto.randomUUID(),
    sourceKey: 'a'.repeat(64),
    refundOf: null,
    payerId: null,
    consumerId: null,
    groupCategoryId: null,
    ...changes,
  };
}

it('names each field a row must fix before it saves, and only the rows that would fail', () => {
  const valid = reviewedRow();
  const undated = reviewedRow({ date: null, issuer: ' ' });
  const foreign = reviewedRow({ currency: 'USD', amount: null, kind: null });

  const problems = previewRowProblems([valid, undated, foreign], 'paste');

  expect([...problems.keys()]).toEqual([undated.clientId, foreign.clientId]);
  expect(problems.get(undated.clientId)).toEqual(['issuer', 'date']);
  expect(problems.get(foreign.clientId)).toEqual(['amount', 'currency', 'kind']);
});

it('marks an impossible date and a refund without its original purchase', () => {
  const impossible = reviewedRow({ date: '2026-02-30' });
  const refund = reviewedRow({ kind: 'refund', refundOf: 'not-a-transaction-id' });

  const problems = previewRowProblems([impossible, refund], 'file');

  expect(problems.get(impossible.clientId)).toEqual(['date']);
  expect(problems.get(refund.clientId)).toEqual(['refund']);
});

it('builds the same payload the save request parses for a row without problems', () => {
  const row = reviewedRow({ amount: 3_000 });

  expect(previewRowProblems([row], 'paste').size).toBe(0);
  expect(transactionInputSchema.parse(previewTransactionCandidate(row, 'paste'))).toMatchObject({
    amount: 3_000,
    classification: 'suggested',
    source: 'paste',
    refundOf: null,
  });
});

it('asks before Back closes the import sheet over unkept read rows, and never closes it silently', () => {
  const idle = { busy: false, askingToKeep: false };
  expect(sheetBackStep({ ...idle, leavesUnkeptRows: true })).toBe('ask-before-closing');
  expect(sheetBackStep({ ...idle, leavesUnkeptRows: false })).toBe('close');
  expect(sheetBackStep({ busy: false, askingToKeep: true, leavesUnkeptRows: true })).toBe('stay');
  expect(sheetBackStep({ busy: true, askingToKeep: false, leavesUnkeptRows: true })).toBe('wait');
});

it('nets the reviewed rows in exact won and counts, never zeroes or adds, rows without a saveable won amount', () => {
  const rows = [
    reviewedRow({ amount: 12_500 }),
    reviewedRow({ amount: 4_800, kind: 'refund' }),
    reviewedRow({ amount: 3_000, kind: null }),
    reviewedRow({ amount: null, currency: null }),
    reviewedRow({ amount: 1_000_000_001 }),
    reviewedRow({ amount: 0 }),
    reviewedRow({ amount: 12.5 }),
    reviewedRow({ amount: 1_500, currency: 'JPY' }),
    reviewedRow({ amount: 13, currency: 'USD' }),
    reviewedRow({ amount: 2_000, currency: null }),
  ];

  expect(sumReviewedRows(rows)).toEqual({ netWon: 10_700, rowsLeftOut: 7 });
  expect(sumReviewedRows([])).toEqual({ netWon: 0, rowsLeftOut: 0 });
});

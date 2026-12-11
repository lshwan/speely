import { describe, expect, it } from 'vitest';
import {
  previewTableRows,
  confirmedTableExtraction,
  readImportTable,
  suggestTableHeader,
  tableSelectionSignProblem,
  tableSelectionTotalWon,
} from '../../domain/extraction/table-import';

it('suggests the detailed header after blank and billing summary rows without removing any source', () => {
  const source =
    '"","","",""\n명세서,,,\n결제정보,출금일,결제금액,\n계좌,2026-09-01,1000,\n거래일자,가맹점명,이용금액,결제원금\n2026-08-01,시험가게,3000,1000';
  const table = readImportTable(source);
  expect(suggestTableHeader(table)).toBe(4);
  expect(table).toHaveLength(6);
  expect(
    previewTableRows(source, 4, { dateColumn: 1, merchantColumn: 2, amountColumn: 3 }, '')[0],
  ).toMatchObject({ amount: 3000, date: '2026-08-01' });
  expect(suggestTableHeader(readImportTable('a,b\nc,d'))).toBe(0);
});

const raw = '가맹점,결제원금,이용일,이용금액\n가게,1000,08.01,"3,000"\n합계,1000,,3000';

const mapping = { merchantColumn: 1, amountColumn: 4, dateColumn: 3 };

it('requires an explicit year and keeps summary rows visible but ineligible', () => {
  expect(previewTableRows(raw, 0, mapping, '')[0].reason).toContain('연도');
  const rows = previewTableRows(raw, 0, mapping, '2026');
  expect(rows[0]).toMatchObject({
    merchant: '가게',
    amount: 3000,
    date: '2026-08-01',
    reason: null,
  });
  expect(rows[1].reason).toBeTruthy();
});

it('copies the selected original amount and source row without inventing time or classification', () => {
  const rows = confirmedTableExtraction(raw, 0, mapping, '2026', [1], {
    issuer: '시험카드',
    kind: 'purchase',
    installments: 1,
  });

  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ amount: 3000, time: null, category: '기타', sectionIndex: 2 });

  expect(rows[0].sourceExcerpt).toContain('"3,000"');
  expect(() =>
    confirmedTableExtraction(raw, 0, mapping, '2026', [1, 2], {
      issuer: '시험카드',
      kind: 'purchase',
      installments: 1,
    }),
  ).toThrow();
});

it('does not turn a negative refund into a purchase or accept malformed thousands separators', () => {
  const refund = '가맹점,금액,날짜\n가게,-3000,2026-08-01';
  const cols = { merchantColumn: 1, amountColumn: 2, dateColumn: 3 };

  expect(() =>
    confirmedTableExtraction(refund, 0, cols, '', [1], {
      issuer: '시험',
      kind: 'purchase',
      installments: 1,
    }),
  ).toThrow('취소');
  expect(
    confirmedTableExtraction(refund, 0, cols, '', [1], {
      issuer: '시험',
      kind: 'refund',
      installments: 1,
    })[0].amount,
  ).toBe(3000);
  expect(previewTableRows(refund.replace('-3000', '"3,00"'), 0, cols, '')[0].reason).toContain(
    '이용금액',
  );
});

it('rejects repeated selections, invalid dates and rows outside the source', () => {
  for (const selected of [[1, 1], [999], []])
    expect(() =>
      confirmedTableExtraction(raw, 0, mapping, '2026', selected, {
        issuer: '시험',
        kind: 'purchase',
        installments: 1,
      }),
    ).toThrow();

  expect(previewTableRows(raw.replace('08.01', '02.30'), 0, mapping, '2026')[0].reason).toContain(
    '날짜',
  );
});

describe('signed amounts', () => {
  const columns = { merchantColumn: 1, amountColumn: 2, dateColumn: 3 };
  const settings = { issuer: '시험카드', installments: 1 };
  const mixed = [
    '가맹점,금액,날짜',
    '첫가게,"12,300",2026-08-01',
    '환불가게,-45000,2026-08-02',
    '둘째가게,"35,000원",2026-08-03',
    '셋째가게,0,2026-08-04',
  ].join('\n');
  const allNegative = '가맹점,금액,날짜\n환불가게,-3000,2026-08-01\n환불둘,"-1,250",2026-08-02';
  const allPositive = '가맹점,금액,날짜\n가게,3000,2026-08-01\n가게둘,"1,250원",2026-08-02';

  function selectedRowIndexes(raw: string): number[] {
    return previewTableRows(raw, 0, columns, '')
      .filter(row => !row.reason)
      .map(row => row.rowIndex);
  }

  it('keeps each row sign and totals the selection as an exact signed sum', () => {
    const rows = previewTableRows(mixed, 0, columns, '');
    expect(rows.map(row => row.amount)).toEqual([12_300, -45_000, 35_000, 0]);
    expect(tableSelectionTotalWon(rows, [1, 2, 3], '')).toBe(2_300);
    expect(tableSelectionTotalWon(rows, [2], '')).toBe(-45_000);
    expect(tableSelectionTotalWon(previewTableRows(allNegative, 0, columns, ''), [1, 2], '')).toBe(
      -4_250,
    );
    expect(tableSelectionTotalWon(previewTableRows(allPositive, 0, columns, ''), [1, 2], '')).toBe(
      4_250,
    );
  });

  it('totals the selection as its ledger effect once a kind is chosen, refunds negative', () => {
    const positiveRows = previewTableRows(allPositive, 0, columns, '');
    const negativeRows = previewTableRows(allNegative, 0, columns, '');
    expect(tableSelectionTotalWon(positiveRows, [1, 2], 'purchase')).toBe(4_250);
    expect(tableSelectionTotalWon(positiveRows, [1, 2], 'refund')).toBe(-4_250);
    expect(tableSelectionTotalWon(negativeRows, [1, 2], 'refund')).toBe(-4_250);
    expect(tableSelectionTotalWon(negativeRows, [1], 'refund')).toBe(-3_000);
  });

  it('refuses a selection that mixes plus and minus amounts whichever kind is chosen', () => {
    for (const [kind, refusal] of [
      ['purchase', '양수·음수 금액은 함께 가져올 수 없어요 · 선택 해제할 행: 3'],
      ['refund', '양수·음수 금액은 함께 가져올 수 없어요 · 선택 해제할 행: 2, 4'],
    ] as const) {
      const selection = [1, 2, 3];
      const selectedRows = previewTableRows(mixed, 0, columns, '').filter(row =>
        selection.includes(row.rowIndex),
      );
      expect(tableSelectionSignProblem(selectedRows, kind)).toBe(refusal);
      expect(() =>
        confirmedTableExtraction(mixed, 0, columns, '', selection, { ...settings, kind }),
      ).toThrow(refusal);
    }
  });

  it('saves an all-negative table only as refunds, with the amounts made positive', () => {
    const selection = selectedRowIndexes(allNegative);
    expect(() =>
      confirmedTableExtraction(allNegative, 0, columns, '', selection, {
        ...settings,
        kind: 'purchase',
      }),
    ).toThrow('취소');
    const refunds = confirmedTableExtraction(allNegative, 0, columns, '', selection, {
      ...settings,
      kind: 'refund',
    });
    expect(refunds.map(row => [row.kind, row.amount])).toEqual([
      ['refund', 3_000],
      ['refund', 1_250],
    ]);
  });

  it('saves an all-positive table as purchases with the exact amounts', () => {
    const purchases = confirmedTableExtraction(
      allPositive,
      0,
      columns,
      '',
      selectedRowIndexes(allPositive),
      { ...settings, kind: 'purchase' },
    );
    expect(purchases.map(row => [row.kind, row.amount])).toEqual([
      ['purchase', 3_000],
      ['purchase', 1_250],
    ]);
  });
});

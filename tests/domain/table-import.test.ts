import { expect, it } from 'vitest';
import {
  previewTableRows,
  confirmedTableExtraction,
  readImportTable,
  suggestTableHeader,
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

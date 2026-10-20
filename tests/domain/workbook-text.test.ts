import { describe, it, expect } from 'vitest';
import { utils, write } from 'xlsx';
import {
  decodeWorkbookSheets,
  decodeWorkbookText,
  workbookByteLimit,
} from '../../domain/extraction/workbook-text';

function fixture(rows: unknown[][], type: 'xlsx' | 'xls' = 'xlsx') {
  const book = utils.book_new();
  utils.book_append_sheet(book, utils.aoa_to_sheet(rows), '거래');
  return write(book, { type: 'array', bookType: type }) as ArrayBuffer;
}

describe('local spreadsheet container decoding', () => {
  it.each(['xls', 'xlsx'] as const)(
    'preserves quoted cells, empty columns and multiple amounts in %s',
    type => {
      const text = decodeWorkbookText(
        fixture(
          [
            ['가맹점', '이용금액', '결제원금', '비고'],
            ['시험 "가게"', 30000, 10000, '첫째\n둘째'],
            ['합계', 30000, null, null],
          ],
          type,
        ),
      );
      expect(text).toContain('"시험 ""가게""","30000","10000","첫째\n둘째"');
      expect(text).toContain('"합계","30000","",""');
    },
  );

  it('does not execute formulas or render embedded HTML', () => {
    const text = decodeWorkbookText(
      fixture([['<img src=x onerror=alert(1)>', '=HYPERLINK("https://example.invalid")']]),
    );
    expect(text).toContain('<img src=x onerror=alert(1)>');
    expect(text).toContain('=HYPERLINK');
  });

  it('rejects oversized input and unsupported containers', () => {
    expect(() => decodeWorkbookText(new ArrayBuffer(workbookByteLimit + 1))).toThrow('2MB');
    expect(() =>
      decodeWorkbookText(new TextEncoder().encode('<html>not a workbook</html>').buffer),
    ).toThrow('형식');
  });

  it('rejects overlong output rather than silently dropping cells', () => {
    expect(() => decodeWorkbookText(fixture([['가'.repeat(12001)]]))).toThrow('12,000자');
  });

  it('rejects excessive declared ZIP expansion before parsing', () => {
    const bytes = new Uint8Array(fixture([['small']]));
    const view = new DataView(bytes.buffer);

    for (let i = 0; i < bytes.length - 46; i++)
      if (view.getUint32(i, true) === 0x02014b50) {
        view.setUint32(i + 24, 30_000_000, true);
        break;
      }

    expect(() => decodeWorkbookText(bytes.buffer)).toThrow('압축 구조');
  });

  it("returns each sheet separately and beyond one import's length, for chunking", () => {
    const book = utils.book_new();
    utils.book_append_sheet(
      book,
      utils.aoa_to_sheet(Array.from({ length: 400 }, (_, i) => [`row ${i}`, '가'.repeat(30)])),
      'A',
    );
    utils.book_append_sheet(book, utils.aoa_to_sheet([['second', 200]]), 'B');
    const sheets = decodeWorkbookSheets(write(book, { type: 'array', bookType: 'xlsx' }));
    expect(sheets).toHaveLength(2);
    expect(sheets[0].length).toBeGreaterThan(12000);
    expect(sheets[1]).toBe('"second","200"');
  });

  it('retains every sheet instead of silently taking the first', () => {
    const book = utils.book_new();
    utils.book_append_sheet(book, utils.aoa_to_sheet([['first', 100]]), 'A');
    utils.book_append_sheet(book, utils.aoa_to_sheet([['second', 200]]), 'B');
    const text = decodeWorkbookText(write(book, { type: 'array', bookType: 'xlsx' }));
    expect(text).toBe('"first","100"\n\n"second","200"');
  });
});

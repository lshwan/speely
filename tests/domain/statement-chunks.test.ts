import { expect, it } from 'vitest';
import { utils, write } from 'xlsx';
import { chunkStatementText } from '../../domain/extraction/statement-chunks';
import { importTextLimit, previewRowLimit } from '../../domain/extraction/import-limits';
import { readImportTable, suggestTableHeader } from '../../domain/extraction/table-import';
import { decodeWorkbookSheets } from '../../domain/extraction/workbook-text';

const preamble = '명세서,,\n결제정보,출금일,결제금액\n';

const header = '거래일자,가맹점명,이용금액,결제원금';

function sheet(rowCount: number, cellWidth = 10) {
  const rows = Array.from(
    { length: rowCount },
    (_, i) =>
      `2026.08.${String((i % 28) + 1).padStart(2, '0')},${'가'.repeat(cellWidth)}${i},${1000 + i},${1000 + i}`,
  );
  return `${preamble}${header}\n${rows.join('\n')}`;
}

function dataRows(part: string) {
  const lines = part.split('\n');
  return lines.slice(lines.indexOf(header) + 1);
}

it('keeps text that fits one import whole, joining sheets as before', () => {
  expect(chunkStatementText(['a,b\n1,2', '', 'c,d\n3,4'])).toEqual(['a,b\n1,2\n\nc,d\n3,4']);
});

it('splits a long sheet after its labels so every source row lands in exactly one part', () => {
  const source = sheet(260, 40);
  expect(source.length).toBeGreaterThan(importTextLimit);

  const parts = chunkStatementText([source]);
  expect(parts.length).toBeGreaterThan(1);
  expect(parts[0].startsWith(`${preamble}${header}\n`)).toBe(true);
  for (const part of parts.slice(1)) expect(part.startsWith(`${header}\n`)).toBe(true);

  for (const part of parts) {
    expect(part.length).toBeLessThanOrEqual(importTextLimit);
    expect(dataRows(part).length).toBeLessThanOrEqual(previewRowLimit);
    const table = readImportTable(part);
    expect(table[suggestTableHeader(table)].raw.trim()).toBe(header);
  }

  expect(parts.flatMap(dataRows)).toEqual(dataRows(source));
  expect(
    parts
      .join('\n')
      .split('\n')
      .filter(line => line === preamble.split('\n')[0]),
  ).toHaveLength(1);
});

it('caps a part at one preview of rows', () => {
  const parts = chunkStatementText([sheet(250, 40)]);
  expect(parts.map(part => dataRows(part).length).every(count => count <= previewRowLimit)).toBe(
    true,
  );
  expect(parts.flatMap(dataRows)).toHaveLength(250);
});

it('keeps quoted cells with line breaks and CRLF rows inside a single row', () => {
  const rows = Array.from(
    { length: 150 },
    (_, i) => `2026.08.01,"줄\n바꿈 ${'나'.repeat(60)} ${i}",${i + 1},${i + 1}`,
  );
  const parts = chunkStatementText([`${header}\r\n${rows.join('\r\n')}`]);
  const recovered = parts.flatMap(part =>
    readImportTable(part)
      .slice(1)
      .map(record => record.cells[1]),
  );
  expect(recovered).toEqual(rows.map((_, i) => `줄\n바꿈 ${'나'.repeat(60)} ${i}`));
});

it('chunks each long sheet separately and keeps short sheets whole', () => {
  const parts = chunkStatementText([sheet(3), sheet(260, 40)]);
  expect(parts[0]).toBe(sheet(3));
  expect(parts.slice(1).flatMap(dataRows)).toEqual(dataRows(sheet(260, 40)));
});

it('never repeats rows above a wider label row in later parts', () => {
  const domestic = Array.from({ length: 30 }, (_, i) => `2026.08.01,국내${i},${i + 1}`).join('\n');
  const overseas = Array.from(
    { length: 250 },
    (_, i) => `2026.08.02,해외${'가'.repeat(30)}${i},${i + 1},USD,${i}`,
  ).join('\n');
  const parts = chunkStatementText([
    `이용일,가맹점,금액\n${domestic}\n\n이용일,가맹점,금액,통화,현지금액\n${overseas}`,
  ]);
  const domesticCopies = parts.map(
    part => part.split('\n').filter(line => line.includes(',국내')).length,
  );
  expect(domesticCopies).toEqual([30, ...parts.slice(1).map(() => 0)]);
});

it('refuses long text without a label row instead of cutting messages apart', () => {
  const messages = Array.from(
    { length: 300 },
    (_, i) => `[Web발신]\n합성카드 승인\n홍*동\n${1000 + i}원 일시불\n09/14 12:13\n합성가맹점${i}`,
  ).join('\n\n');
  expect(() => chunkStatementText([messages])).toThrow('열 제목 행을 찾지 못해');

  const quoted = Array.from(
    { length: 900 },
    (_, i) => `[Web발신]\n합성카드 승인 가맹점 "합성${i}"\n${1000 + i}원`,
  ).join('\n\n');
  expect(() => chunkStatementText([quoted])).toThrow('열 제목 행을 찾지 못해');

  const headerless = Array.from(
    { length: 400 },
    (_, i) => `2026.08.01,합성가맹점${'가'.repeat(20)}${i},${i + 1}`,
  ).join('\n');
  expect(() => chunkStatementText([headerless])).toThrow('열 제목 행을 찾지 못해');
});

it('does not make a part of trailing blank lines', () => {
  const parts = chunkStatementText([`${sheet(200, 40)}\n\n\n`]);
  expect(parts).toHaveLength(2);
  expect(parts.flatMap(dataRows)).toEqual(dataRows(sheet(200, 40)));
});

it("does not offer parts made only of a workbook's empty formatted rows", () => {
  const purchases = Array.from({ length: 200 }, (_, i) => [
    '2026.08.01',
    `합성가맹점${'가'.repeat(30)}${i}`,
    1000 + i,
  ]);
  const emptyRows = Array.from({ length: 120 }, () => ['', '', '']);
  const book = utils.book_new();
  utils.book_append_sheet(
    book,
    utils.aoa_to_sheet([
      ['이용일', '가맹점', '금액'],
      ...purchases,
      ...emptyRows,
      ['합계', '', ''],
      ...emptyRows,
    ]),
    '명세서',
  );
  const sheets = decodeWorkbookSheets(write(book, { type: 'array', bookType: 'xlsx' }));

  const parts = chunkStatementText(sheets);
  const purchaseCounts = parts.map(
    part => part.split('\n').filter(line => line.includes('합성가맹점')).length,
  );
  expect(purchaseCounts).toEqual([100, 100]);
  expect(parts.at(-1)).toContain('"합계"');
  expect(parts.at(-1)?.endsWith('"합계","",""')).toBe(true);
});

it('refuses text it cannot split rather than dropping rows', () => {
  expect(() =>
    chunkStatementText([`${header}\n2026.08.01,${'가'.repeat(importTextLimit)},1,1`]),
  ).toThrow('나눌 수 없어요');
  expect(() => chunkStatementText(['', ' '])).toThrow('읽을 내용이 없어요');
});

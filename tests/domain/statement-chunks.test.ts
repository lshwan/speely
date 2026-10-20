import { expect, it } from 'vitest';
import { utils, write } from 'xlsx';
import { chunkStatementText } from '../../domain/extraction/statement-chunks';
import { importTextLimit, previewRowLimit } from '../../domain/extraction/import-limits';
import { readImportTable, suggestTableHeader } from '../../domain/extraction/table-import';
import { decodeWorkbookSheets } from '../../domain/extraction/workbook-text';

const preamble = '명세서,,\n결제정보,출금일,결제금액\n';

const preambleTitle = preamble.split('\n')[0];

const header = '거래일자,가맹점명,이용금액,결제원금';

function buildSheetText(rowCount: number, cellWidth = 10): string {
  const rows = Array.from(
    { length: rowCount },
    (_, index) =>
      `2026.08.${String((index % 28) + 1).padStart(2, '0')},${'가'.repeat(cellWidth)}${index},${1000 + index},${1000 + index}`,
  );
  return `${preamble}${header}\n${rows.join('\n')}`;
}

function dataRowsOf(part: string): string[] {
  const lines = part.split('\n');
  return lines.slice(lines.indexOf(header) + 1);
}

it('keeps text that fits one import whole, joining sheets as before', () => {
  expect(chunkStatementText(['a,b\n1,2', '', 'c,d\n3,4'])).toEqual(['a,b\n1,2\n\nc,d\n3,4']);
});

it('splits a long sheet after its labels so every source row lands in exactly one part', () => {
  const source = buildSheetText(260, 40);
  expect(source.length).toBeGreaterThan(importTextLimit);

  const parts = chunkStatementText([source]);

  expect(parts.length).toBeGreaterThan(1);
  expect(parts[0].startsWith(`${preamble}${header}\n`)).toBe(true);
  for (const part of parts.slice(1)) expect(part.startsWith(`${header}\n`)).toBe(true);

  for (const part of parts) {
    expect(part.length).toBeLessThanOrEqual(importTextLimit);
    expect(dataRowsOf(part).length).toBeLessThanOrEqual(previewRowLimit);

    const table = readImportTable(part);
    expect(table[suggestTableHeader(table)].raw.trim()).toBe(header);
  }

  expect(parts.flatMap(dataRowsOf)).toEqual(dataRowsOf(source));
  expect(
    parts
      .join('\n')
      .split('\n')
      .filter(line => line === preambleTitle),
  ).toHaveLength(1);
});

it('caps a part at one preview of rows', () => {
  const parts = chunkStatementText([buildSheetText(250, 40)]);
  const rowCounts = parts.map(part => dataRowsOf(part).length);

  expect(rowCounts.every(count => count <= previewRowLimit)).toBe(true);
  expect(parts.flatMap(dataRowsOf)).toHaveLength(250);
});

it('keeps quoted cells with line breaks and CRLF rows inside a single row', () => {
  const rows = Array.from(
    { length: 150 },
    (_, index) => `2026.08.01,"줄\n바꿈 ${'나'.repeat(60)} ${index}",${index + 1},${index + 1}`,
  );
  const parts = chunkStatementText([`${header}\r\n${rows.join('\r\n')}`]);
  const recovered = parts.flatMap(part =>
    readImportTable(part)
      .slice(1)
      .map(record => record.cells[1]),
  );

  expect(recovered).toEqual(rows.map((_, index) => `줄\n바꿈 ${'나'.repeat(60)} ${index}`));
});

it('chunks each long sheet separately and keeps short sheets whole', () => {
  const parts = chunkStatementText([buildSheetText(3), buildSheetText(260, 40)]);

  expect(parts[0]).toBe(buildSheetText(3));
  expect(parts.slice(1).flatMap(dataRowsOf)).toEqual(dataRowsOf(buildSheetText(260, 40)));
});

it('never repeats rows above a wider label row in later parts', () => {
  const domestic = Array.from(
    { length: 30 },
    (_, index) => `2026.08.01,국내${index},${index + 1}`,
  ).join('\n');
  const overseas = Array.from(
    { length: 250 },
    (_, index) => `2026.08.02,해외${'가'.repeat(30)}${index},${index + 1},USD,${index}`,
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
    (_, index) =>
      `[Web발신]\n합성카드 승인\n홍*동\n${1000 + index}원 일시불\n09/14 12:13\n합성가맹점${index}`,
  ).join('\n\n');
  expect(() => chunkStatementText([messages])).toThrow('열 제목 행을 찾지 못해');

  const quoted = Array.from(
    { length: 900 },
    (_, index) => `[Web발신]\n합성카드 승인 가맹점 "합성${index}"\n${1000 + index}원`,
  ).join('\n\n');
  expect(() => chunkStatementText([quoted])).toThrow('열 제목 행을 찾지 못해');

  const headerless = Array.from(
    { length: 400 },
    (_, index) => `2026.08.01,합성가맹점${'가'.repeat(20)}${index},${index + 1}`,
  ).join('\n');
  expect(() => chunkStatementText([headerless])).toThrow('열 제목 행을 찾지 못해');
});

it('does not make a part of trailing blank lines', () => {
  const parts = chunkStatementText([`${buildSheetText(200, 40)}\n\n\n`]);

  expect(parts).toHaveLength(2);
  expect(parts.flatMap(dataRowsOf)).toEqual(dataRowsOf(buildSheetText(200, 40)));
});

it("does not offer parts made only of a workbook's empty formatted rows", () => {
  const purchases = Array.from({ length: 200 }, (_, index) => [
    '2026.08.01',
    `합성가맹점${'가'.repeat(30)}${index}`,
    1000 + index,
  ]);
  const emptyRows = Array.from({ length: 120 }, () => ['', '', '']);
  const workbook = utils.book_new();
  utils.book_append_sheet(
    workbook,
    utils.aoa_to_sheet([
      ['이용일', '가맹점', '금액'],
      ...purchases,
      ...emptyRows,
      ['합계', '', ''],
      ...emptyRows,
    ]),
    '명세서',
  );
  const sheets = decodeWorkbookSheets(write(workbook, { type: 'array', bookType: 'xlsx' }));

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

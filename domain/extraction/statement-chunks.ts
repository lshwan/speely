import { records } from './csv-framing';
import { importTextLimit, previewRowLimit } from './import-limits';
import { isHeaderRow, suggestTableHeader, tableDelimiter } from './table-import';

const notATableMessage =
  '표의 열 제목 행을 찾지 못해 나눌 수 없어요. 12,000자 이하로 나눠서 가져오세요.';

type TableRecord = ReturnType<typeof records>[number];

/** A blank line, or a spreadsheet row whose cells are all empty (a workbook row arrives as `"",""`). */
function isBlankRecord(row: TableRecord): boolean {
  return row.cells.every(cell => !cell.trim());
}

/**
 * A row the preview could import needs a readable date and amount, so it has at least two cells holding a number.
 * Counting only these keeps every part within one preview while totals and notes ride along with their part.
 */
function mayHoldTransaction(row: TableRecord): boolean {
  return row.cells.filter(cell => /\p{N}/u.test(cell)).length >= 2;
}

/** The sheet's records without trailing blank rows, which hold no transaction and would otherwise fill a part of their own. */
function tableRecords(sheet: string): TableRecord[] {
  let rows: TableRecord[];
  try {
    rows = records(sheet, tableDelimiter(sheet));
  } catch (error) {
    // Text that does not even parse as CSV (quotes inside card SMS) is not a table to split.
    throw new Error(notATableMessage, { cause: error });
  }

  let end = rows.length;
  while (end > 0 && isBlankRecord(rows[end - 1])) end--;
  return rows.slice(0, end);
}

function withLineEnd(rowText: string): string {
  return rowText.endsWith('\n') ? rowText : rowText + '\n';
}

/**
 * A sheet too long for one import, split after its column-label row. The first part keeps every row above the
 * labels; each later part starts with the label row alone, so no source row is repeated as importable content.
 */
function chunkSheet(sheet: string): string[] {
  if (sheet.length <= importTextLimit) return [sheet];

  const rows = tableRecords(sheet);
  const header = suggestTableHeader(rows);
  const headerRow = rows[header];
  // Without a real label row this is not a table (card SMS, a headerless CSV): splitting it would cut messages apart.
  if (!headerRow || !isHeaderRow(headerRow.cells)) throw new Error(notATableMessage);
  if (rows.length <= header + 1)
    throw new Error('표의 제목 아래에 나눌 행이 없어요. 필요한 범위를 복사해 가져오세요.');

  const labels = withLineEnd(headerRow.raw);
  const chunks: string[] = [];
  let prefix = rows
    .slice(0, header + 1)
    .map(row => withLineEnd(row.raw))
    .join('');
  let pending: string[] = [];
  let pendingLength = prefix.length;
  let pendingTransactionRows = 0;

  const flush = () => {
    if (pending.length) chunks.push((prefix + pending.join('')).replace(/\r?\n$/, ''));

    prefix = labels;
    pending = [];
    pendingLength = prefix.length;
    pendingTransactionRows = 0;
  };

  for (const row of rows.slice(header + 1)) {
    const rowText = withLineEnd(row.raw);
    const transaction = mayHoldTransaction(row);
    const rowLimitReached = transaction && pendingTransactionRows >= previewRowLimit;
    if (pending.length && (rowLimitReached || pendingLength + rowText.length > importTextLimit))
      flush();
    if (prefix.length + rowText.length > importTextLimit)
      throw new Error(
        '제목 부분이나 한 행이 너무 길어 나눌 수 없어요. 필요한 범위를 복사해 가져오세요.',
      );

    pending.push(rowText);
    pendingLength += rowText.length;
    if (transaction) pendingTransactionRows++;
  }

  flush();
  return chunks;
}

/**
 * Statement text in parts that each fit one import. Text that already fits stays whole. A longer sheet is split
 * after its column-label row, each row after the labels landing in exactly one part, in order.
 */
export function chunkStatementText(sheets: readonly string[]): string[] {
  const filled = sheets.filter(sheet => sheet.trim());
  if (!filled.length) throw new Error('파일에 읽을 내용이 없어요.');

  const whole = filled.join('\n\n');
  if (whole.length <= importTextLimit) return [whole];

  return filled.flatMap(chunkSheet);
}

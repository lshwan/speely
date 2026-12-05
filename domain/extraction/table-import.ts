import { z } from 'zod';
import { records } from './csv-framing';
import { importTextLimit } from './import-limits';
import { dateSchema } from '../contracts';
import { captureExtractionSchema } from './capture-reader';
import { validateTableMapping, type TableMapping } from './table-mapping';

/** The kind the user picks for the selected rows; '' until they pick one. */
export const tableRowKindChoiceSchema = z.enum(['', 'purchase', 'refund']);

export type TableRowKindChoice = z.infer<typeof tableRowKindChoiceSchema>;

/** Which rows the selection draws from, by the sign of their amount. */
export const amountSignFilterSchema = z.enum(['all', 'positive', 'negative']);

export type AmountSignFilter = z.infer<typeof amountSignFilterSchema>;

/** A table copied from a spreadsheet is tab-separated when its first line has a tab; otherwise it is CSV. */
export function tableDelimiter(raw: string): string {
  return raw.split('\n')[0].includes('\t') ? '\t' : ',';
}

export function readImportTable(raw: string) {
  if (!raw.trim() || raw.length > importTextLimit)
    throw new Error('표는 12,000자 이하로 가져오세요.');
  const parsed = records(raw, tableDelimiter(raw));

  if (
    parsed.length < 2 ||
    parsed.length > 5000 ||
    Math.max(...parsed.map(r => r.cells.length)) > 64
  )
    throw new Error('표의 행과 열을 확인해 주세요.');

  return parsed;
}

/** The row's non-empty cells when they read as column labels: at least three, none holding a number. */
function headerLabels(cells: readonly string[]): string[] | undefined {
  const labels = cells.map(cell => cell.trim()).filter(Boolean);
  if (labels.length < 3 || labels.some(cell => /\p{N}/u.test(cell))) return undefined;

  return labels;
}

export function isHeaderRow(cells: readonly string[]): boolean {
  return headerLabels(cells) !== undefined;
}

// Suggest only a structural starting row, never transaction fields. Keep all
// source rows intact and require the user to check this editable candidate.
export function suggestTableHeader(table: ReturnType<typeof readImportTable>): number {
  let candidate = 0,
    score = 0;

  for (const [index, row] of table.entries()) {
    const labels = headerLabels(row.cells);
    if (!labels) continue;

    if (labels.length > score) {
      candidate = index;
      score = labels.length;
    }
  }

  return candidate;
}

function cellDate(value: string, year: string) {
  const full = value.trim().match(/^(\d{4})[.\/-](\d{1,2})[.\/-](\d{1,2})\.?$/);
  const partial = value.trim().match(/^(\d{1,2})[.\/-](\d{1,2})\.?$/);
  const parts = full
    ? full.slice(1)
    : partial && /^\d{4}$/.test(year)
      ? [year, ...partial.slice(1)]
      : null;
  if (!parts) return null;
  const parsed = dateSchema.safeParse(
    `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`,
  );
  return parsed.success ? parsed.data : null;
}

export function previewTableRows(
  raw: string,
  headerIndex: number,
  mapping: TableMapping,
  year: string,
) {
  const table = readImportTable(raw),
    header = table[headerIndex];

  if (!header || !validateTableMapping(mapping, header.cells))
    throw new Error('가맹점과 이용금액 열을 선택해 주세요.');

  return table.slice(headerIndex + 1).map((record, offset) => {
    const merchant = record.cells[mapping.merchantColumn - 1]?.trim() ?? '';
    const amountText = record.cells[mapping.amountColumn - 1]?.trim() ?? '';
    const dateText = record.cells[mapping.dateColumn - 1]?.trim() ?? '';
    const numeric = amountText.replace(/,/g, '').replace(/\s*원$/, '');
    const amount = /^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\s*원)?$/.test(amountText)
      ? Math.abs(Number(numeric))
      : null;
    const date = cellDate(dateText, year);
    const reason =
      !merchant || merchant.length > 120
        ? '가맹점 확인 필요'
        : !amount || amount > 1_000_000_000
          ? '이용금액 확인 필요'
          : !date
            ? '날짜·연도 확인 필요'
            : null;

    return {
      rowIndex: headerIndex + offset + 1,
      merchant,
      amount,
      date,
      reason,
      negative: numeric.startsWith('-'),
      sourceExcerpt: header.raw + '\n' + record.raw,
      amountText,
      dateText,
    };
  });
}

export function confirmedTableExtraction(
  raw: string,
  headerIndex: number,
  mapping: TableMapping,
  year: string,
  selected: number[],
  settings: { issuer: string; kind: 'purchase' | 'refund'; installments: number },
) {
  const preview = previewTableRows(raw, headerIndex, mapping, year),
    chosen = new Set(selected);

  if (chosen.size !== selected.length || !chosen.size || chosen.size > 100)
    throw new Error('1~100개의 서로 다른 행을 선택하세요.');
  if (!settings.issuer.trim() || settings.issuer.trim().length > 40)
    throw new Error('카드사를 입력해 주세요.');
  const rows = preview.filter(row => chosen.has(row.rowIndex));
  if (rows.length !== chosen.size || rows.some(row => row.reason))
    throw new Error('선택한 행의 가맹점·이용금액·날짜를 확인하세요.');
  if (settings.kind === 'purchase' && rows.some(row => row.negative))
    throw new Error('음수 금액은 취소·환불 여부를 확인하고 별도로 가져오세요.');

  return captureExtractionSchema.parse(
    rows.map(row => ({
      issuer: settings.issuer.trim(),
      merchant: row.merchant,
      amount: row.amount,
      currency: 'KRW',
      date: row.date,
      time: null,
      kind: settings.kind,
      installments: settings.installments,
      category: '기타',
      evidence: {
        issuer: null,
        merchant: row.merchant,
        amount: row.amountText,
        date: row.dateText,
        time: null,
        kind: null,
      },
      issues: [],
      sourceExcerpt: row.sourceExcerpt,
      sectionIndex: row.rowIndex + 1,
      sectionCount: readImportTable(raw).length,
    })),
  );
}

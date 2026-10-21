import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { read, utils } from 'xlsx';

/** Where a statement's transactions sit, read by a person from the file; positions only, never contents. */
export type StatementLayout = {
  headerRow: number;
  dateColumn: number;
  merchantColumn: number;
  amountColumn: number;
  shortDateYear?: number;
};
export type StatementFile = { name: string; bytes: Buffer; layout: StatementLayout };
export type StatementRow = { merchant: string; amountWon: number; date: string };
/** Transactions the statement states, plus 1-based sheet rows that look like transactions but lack a merchant. */
export type StatementContents = { transactions: StatementRow[]; rowsWithoutMerchant: number[] };

// Keyed by the file's SHA-256 so a different statement never reuses another's layout.
const statementLayouts: Readonly<Record<string, StatementLayout>> = Object.freeze({
  '6850a3479d463580215676b48a2afb999108ea4e7efdb9eaf4f6b61c2d18802a': {
    headerRow: 28,
    dateColumn: 0,
    merchantColumn: 1,
    amountColumn: 2,
  },
  // Its dates are month.day only; the year comes from the statement period.
  '2f3155e42358705eb0c6c2c11cf7d17c60184abd48d53d25235dd28d09952134': {
    headerRow: 1,
    dateColumn: 0,
    merchantColumn: 4,
    amountColumn: 5,
    shortDateYear: 2026,
  },
});

export async function loadStatements(directory: string): Promise<StatementFile[]> {
  const names = (await readdir(directory).catch(() => []))
    .filter(name => /\.xlsx?$/i.test(name))
    .sort();
  if (!names.length)
    throw new Error(`No card statements in ${directory}; device tests run only on real statements`);
  return Promise.all(
    names.map(async name => {
      const bytes = await readFile(join(directory, name));
      const layout = statementLayouts[createHash('sha256').update(bytes).digest('hex')];
      if (!layout)
        throw new Error(
          `${name} has no recorded layout; add its SHA-256 and column positions to statementLayouts`,
        );
      return { name, bytes, layout };
    }),
  );
}

function statementDate(text: string, shortDateYear?: number): string | undefined {
  const parts = text.trim().replace(/\.$/, '').split(/[./-]/);
  if (!parts.every(part => /^\d+$/.test(part))) return undefined;
  if (parts.length === 2 && shortDateYear) parts.unshift(String(shortDateYear));
  if (parts.length !== 3 || parts[0].length !== 4) return undefined;
  return parts.map((part, index) => (index ? part.padStart(2, '0') : part)).join('-');
}

/**
 * Every transaction the statement states. A row whose date cell starts with a digit is a transaction row; if its
 * date or amount cannot be read the layout no longer fits the file, so this throws (with the row number only)
 * instead of quietly checking fewer rows.
 */
export function statementContents(statement: StatementFile): StatementContents {
  const book = read(statement.bytes, { type: 'buffer', cellText: true });
  const cells: string[][] = utils.sheet_to_json(book.Sheets[book.SheetNames[0]], {
    header: 1,
    raw: false,
    defval: '',
    blankrows: true,
  });
  const { headerRow, dateColumn, merchantColumn, amountColumn, shortDateYear } = statement.layout;
  const transactions: StatementRow[] = [];
  const rowsWithoutMerchant: number[] = [];
  for (const [rowIndex, row] of cells.entries()) {
    const dateText = String(row[dateColumn]).trim();
    if (rowIndex <= headerRow || !/^\d/.test(dateText)) continue;

    const date = statementDate(dateText, shortDateYear);
    const amount = String(row[amountColumn]).trim();
    if (!date || !/^-?[\d,]+$/.test(amount))
      throw new Error(
        `${statement.name} row ${rowIndex + 1}: date or amount does not match the recorded layout`,
      );

    const merchant = String(row[merchantColumn]).trim();
    if (!merchant) {
      rowsWithoutMerchant.push(rowIndex + 1);
      continue;
    }

    transactions.push({ merchant, amountWon: Number(amount.replaceAll(',', '')), date });
  }
  return { transactions, rowsWithoutMerchant };
}

/** Row positions and field names that differ; never the values, so failures do not print card data. */
export function rowDifferences(
  expected: readonly StatementRow[],
  actual: readonly StatementRow[],
): string[] {
  const differences =
    expected.length === actual.length
      ? []
      : [`row count ${actual.length}, statement has ${expected.length}`];
  for (let i = 0; i < Math.min(expected.length, actual.length); i++) {
    const fields = (['merchant', 'amountWon', 'date'] as const).filter(
      field => expected[i][field] !== actual[i][field],
    );
    if (fields.length) differences.push(`row ${i + 1}: ${fields.join(', ')}`);
  }
  return differences;
}

const byContent = (left: StatementRow, right: StatementRow) =>
  JSON.stringify(left).localeCompare(JSON.stringify(right));
/** The same comparison regardless of order, for rows gathered across chunks or read back from the ledger. */
export function unorderedRowDifferences(
  expected: readonly StatementRow[],
  actual: readonly StatementRow[],
): string[] {
  return rowDifferences([...expected].sort(byContent), [...actual].sort(byContent));
}

import { createHash } from 'node:crypto';

// The two purchases every synthetic card file carries (scripts/device/ios/ios-file-fixture.ts), as the server must
// hold them after the iOS import: the same fields scripts/device/ios/verify-ios-file.ts checks in SQLite.

/** How the file was read: card text, or a table whose rows the user mapped and Jev categorised. */
export type ImportLayout =
  | { type: 'text' }
  | {
      type: 'table';
      /** 테스트식당's issuer, then 다정카페's: a bulk edit in [I14] makes them differ. */
      issuers: readonly [string, string];
      /** The source row of 테스트식당; 다정카페 is the next one. */
      firstPurchaseRow: number;
    };

export type ExpectedImport = {
  layout: ImportLayout;
  /** A draft case edits 테스트식당 to 9,100원 before it saves. */
  restaurantWon: 9000 | 9100;
};

type ExpectedRow = Readonly<Record<string, unknown>>;

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

// Raw text never leaves the device: a stored row that kept either would be a privacy defect.
const forbiddenFields = ['raw', 'sourceExcerpt'] as const;

function rowKey(layout: ImportLayout, index: number): string {
  switch (layout.type) {
    case 'text':
      return String(index);
    case 'table':
      return `table-row-${layout.firstPurchaseRow + index}`;
    default: {
      const unhandled: never = layout;
      throw new Error(`Unknown import layout ${JSON.stringify(unhandled)}`);
    }
  }
}

function layoutFields(layout: ImportLayout, index: number): ExpectedRow {
  switch (layout.type) {
    case 'text':
      return { issuer: '삼성카드', time: index === 0 ? '12:30' : '10:20' };
    case 'table':
      return {
        issuer: layout.issuers[index],
        time: null,
        category: index === 0 ? '식비' : '카페',
        classification: 'suggested',
      };
    default: {
      const unhandled: never = layout;
      throw new Error(`Unknown import layout ${JSON.stringify(unhandled)}`);
    }
  }
}

/** The two rows the import must have saved, from the file the case wrote. */
export function expectedImportRows(
  { layout, restaurantWon }: ExpectedImport,
  { raw, ownerId }: { raw: string; ownerId: string },
): ExpectedRow[] {
  const date = /\d{4}-\d{2}-\d{2}/.exec(raw)?.[0];
  if (!date) throw new Error('The synthetic card file names no date');
  const sourceDigest = sha256(`file:${raw.replaceAll('\r\n', '\n').trim()}`);
  const purchases = [
    { merchant: '테스트식당', amount: restaurantWon },
    { merchant: '다정카페', amount: 5000 },
  ];
  return purchases.map((purchase, index) => ({
    ...purchase,
    ...layoutFields(layout, index),
    ownerId,
    date,
    source: 'file',
    kind: 'purchase',
    currency: 'KRW',
    payerId: null,
    consumerId: null,
    sourceKey: sha256(`speely-import-v1:${sourceDigest}:${rowKey(layout, index)}`),
  }));
}

/** Every way the saved rows differ from the expected ones; empty when they match. */
export function importedRowProblems(
  saved: readonly Readonly<Record<string, unknown>>[],
  expected: readonly ExpectedRow[],
): string[] {
  const problems: string[] = [];
  if (saved.length !== expected.length)
    problems.push(`${saved.length} rows saved, ${expected.length} expected`);
  for (const expectedRow of expected) {
    const matching = saved.filter(row => row.merchant === expectedRow.merchant);
    const [row] = matching;
    if (matching.length !== 1 || !row) {
      problems.push(`${String(expectedRow.merchant)}: ${matching.length} rows saved, 1 expected`);
      continue;
    }
    for (const [field, value] of Object.entries(expectedRow))
      if (row[field] !== value)
        problems.push(
          `${String(expectedRow.merchant)}.${field}: ${JSON.stringify(row[field])}, expected ${JSON.stringify(value)}`,
        );
    for (const field of forbiddenFields)
      if (row[field] !== undefined)
        problems.push(`${String(expectedRow.merchant)}.${field} was stored`);
  }
  return problems;
}

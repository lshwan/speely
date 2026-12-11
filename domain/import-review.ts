import {
  transactionInputSchema,
  type ExtractedTransaction,
  type TransactionInput,
} from './contracts';
import { signedWon } from './ledger';

/** A read row as the user has corrected it on the review screen. */
export type ReviewedRow = ExtractedTransaction &
  Pick<TransactionInput, 'clientId' | 'refundOf' | 'payerId' | 'consumerId' | 'groupCategoryId'> & {
    sourceKey: string;
  };

/** A field of a read row the user can correct on the review screen. */
export type PreviewField =
  | 'merchant'
  | 'amount'
  | 'date'
  | 'time'
  | 'issuer'
  | 'currency'
  | 'kind'
  | 'installments'
  | 'category'
  | 'people'
  | 'refund';

/** The fields each row still has to fix before it can be saved, by the row's client id. */
export type PreviewProblems = ReadonlyMap<string, readonly PreviewField[]>;

type ImportedSource = Exclude<TransactionInput['source'], 'manual'>;

const fieldOfInput: Record<keyof TransactionInput, PreviewField | null> = {
  clientId: null,
  merchant: 'merchant',
  issuer: 'issuer',
  amount: 'amount',
  currency: 'currency',
  date: 'date',
  time: 'time',
  kind: 'kind',
  installments: 'installments',
  category: 'category',
  groupCategoryId: 'category',
  classification: null,
  source: null,
  sourceKey: null,
  refundOf: 'refund',
  payerId: 'people',
  consumerId: 'people',
};

function isInputKey(key: PropertyKey | undefined): key is keyof TransactionInput {
  return typeof key === 'string' && Object.hasOwn(fieldOfInput, key);
}

/** The save payload a reviewed row would send, not yet validated. */
export function previewTransactionCandidate(row: ReviewedRow, source: ImportedSource): unknown {
  return {
    payerId: row.payerId ?? null,
    consumerId: row.consumerId ?? null,
    clientId: row.clientId,
    sourceKey: row.sourceKey,
    merchant: row.merchant,
    issuer: row.issuer,
    amount: row.amount,
    currency: row.currency,
    date: row.date,
    time: row.time,
    kind: row.kind,
    installments: row.installments,
    category: row.category,
    groupCategoryId: row.groupCategoryId ?? null,
    classification: 'suggested',
    source,
    refundOf: row.kind === 'refund' ? row.refundOf : null,
  };
}

/** The fields a row must fix before it saves, or undefined when it would save as it is. */
function rowProblems(row: ReviewedRow, source: ImportedSource): PreviewField[] | undefined {
  const parsed = transactionInputSchema.safeParse(previewTransactionCandidate(row, source));
  if (parsed.success) return undefined;

  const fields = parsed.error.issues.flatMap(issue => {
    const key = issue.path[0];
    const field = isInputKey(key) ? fieldOfInput[key] : null;
    return field ? [field] : [];
  });
  return [...new Set(fields)];
}

/** Every row that would fail to save, with the fields to fix; a row may fail on no correctable field. */
export function previewRowProblems(
  rows: readonly ReviewedRow[],
  source: ImportedSource,
): PreviewProblems {
  const problems = new Map<string, readonly PreviewField[]>();
  for (const row of rows) {
    const fields = rowProblems(row, source);
    if (fields) problems.set(row.clientId, fields);
  }
  return problems;
}

/** The reviewed rows' exact net in integer won, and how many rows it leaves out. */
export type ReviewedRowsTotal = { netWon: number; rowsLeftOut: number };

/**
 * What the reviewed rows move the ledger by, as saved (refunds subtract; an unset kind counts as a
 * purchase). A row whose amount or currency would not save (missing, invalid, not won) is left out and
 * counted, never read as 0 or added as won.
 */
export function sumReviewedRows(rows: readonly ReviewedRow[]): ReviewedRowsTotal {
  return rows.reduce<ReviewedRowsTotal>(
    (total, row) => {
      const amount = transactionInputSchema.shape.amount.safeParse(row.amount);
      const currency = transactionInputSchema.shape.currency.safeParse(row.currency);
      if (!amount.success || !currency.success)
        return { ...total, rowsLeftOut: total.rowsLeftOut + 1 };
      const rowWon = signedWon({ kind: row.kind ?? 'purchase', amount: amount.data });
      return { ...total, netWon: total.netWon + rowWon };
    },
    { netWon: 0, rowsLeftOut: 0 },
  );
}

/** What Back or Escape does on the import sheet: it never drops read rows without asking. */
export type SheetBackStep = 'wait' | 'stay' | 'ask-before-closing' | 'close';

export function sheetBackStep(sheet: {
  busy: boolean;
  askingToKeep: boolean;
  leavesUnkeptRows: boolean;
}): SheetBackStep {
  if (sheet.busy) return 'wait';
  if (sheet.askingToKeep) return 'stay';
  return sheet.leavesUnkeptRows ? 'ask-before-closing' : 'close';
}

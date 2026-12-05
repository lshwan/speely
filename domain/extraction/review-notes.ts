import type { ExtractedTransaction } from '../contracts';
import { monthDayDate } from '../ledger';

/** The text gave only a month and day; the year is the most recent one that puts the date on or before the day it was read. */
export const yearInferredIssue = 'date:year-inferred';

/** The row reads exactly like an earlier one of the same import: possibly one payment pasted twice. */
export const repeatedIssue = 'source:repeated';

/** Notes the review shows as their own cues, not as missing source evidence. */
export const reviewNoteIssues: ReadonlySet<string> = new Set([yearInferredIssue, repeatedIssue]);

type ReviewedRow = ExtractedTransaction & { readonly issues: readonly string[] };

/** A written year ("2025-", "2025/", "2025년", "24년") means the date is not a month and day alone. */
const writtenYear = /(?<!\d)(?:\d{4}\s*[./-]|\d{2,4}\s*년)/;

/** A written year right before a place in the text, which Jev may have left out of its date span. */
const yearBefore = /(?<!\d)(?:\d{4}\s*[./-]|\d{2,4}\s*년)\s*$/;

/** Whether the evidence, or the text right before any place it occurs, writes a year. */
function writesYear(raw: string, evidence: string): boolean {
  if (writtenYear.test(evidence)) return true;
  for (let start = raw.indexOf(evidence); start >= 0; start = raw.indexOf(evidence, start + 1))
    if (yearBefore.test(raw.slice(0, start))) return true;
  return false;
}

/** A month and day ("12/04", "12월 4일") that is no part of a longer number, date or clock time. */
const monthDayPiece = /(?<![\d.,/:-])(\d{1,2})\s*(?:[./-]|월)\s*(\d{1,2})(?:\s*일)?(?![\d.,/:-])/g;

/**
 * A row whose date evidence holds one month and day and no year ("12/04", "12,500원(일시불)12/04")
 * gets the most recent such date not after `today`, with the evidence narrowed to that piece;
 * the date stays empty when no such day exists.
 */
export function withMonthDayYear<Row extends ReviewedRow>(
  row: Row,
  source: { readonly raw: string; readonly today: string },
): Row {
  const evidence = row.evidence.date;
  if (row.date !== null || evidence === null || !source.raw.includes(evidence)) return row;

  if (writesYear(source.raw, evidence)) return row;

  const pieces = [...evidence.matchAll(monthDayPiece)];
  if (pieces.length !== 1) return row;

  const [piece, month, day] = pieces[0];
  const date = monthDayDate(source.today, Number(month), Number(day));
  if (date === null) return row;

  return {
    ...row,
    date,
    evidence: { ...row.evidence, date: piece },
    issues: [...row.issues.filter(issue => !issue.startsWith('date:')), yearInferredIssue],
  };
}

function readFacts(row: ReviewedRow): string {
  const { issuer, merchant, amount, currency, date, time, kind, installments, evidence } = row;
  return JSON.stringify([
    issuer,
    merchant,
    amount,
    currency,
    date,
    time,
    kind,
    installments,
    evidence,
  ]);
}

/** Rows that read exactly like an earlier row get `repeatedIssue`, so the user keeps or drops each repeat. */
export function markRepeatedRows<Row extends ReviewedRow>(rows: readonly Row[]): Row[] {
  const facts = rows.map(readFacts);
  return rows.map((row, index) =>
    facts.indexOf(facts[index]) < index ? { ...row, issues: [...row.issues, repeatedIssue] } : row,
  );
}

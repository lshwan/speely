import type { ExtractedTransaction } from '../contracts';
import { monthDayDate } from '../ledger';

/** The text gave only a month and day; the year is the most recent one that puts the date on or before the day it was read. */
export const yearInferredIssue = 'date:year-inferred';

/** The row reads exactly like an earlier one of the same import: possibly one payment pasted twice. */
export const repeatedIssue = 'source:repeated';

/** Notes the review shows as their own cues, not as missing source evidence. */
export const reviewNoteIssues: ReadonlySet<string> = new Set([yearInferredIssue, repeatedIssue]);

type ReviewedRow = ExtractedTransaction & { readonly issues: readonly string[] };

const monthDayEvidence = /^(\d{1,2})\s*(?:[./-]|월)\s*(\d{1,2})\s*일?$/;

/** A row whose date evidence is a month and day only ("12/04", "12월 4일") gets the most recent such date not after `today`; the year stays empty when no such date exists. */
export function withMonthDayYear<Row extends ReviewedRow>(
  row: Row,
  source: { readonly raw: string; readonly today: string },
): Row {
  const evidence = row.evidence.date;
  if (row.date !== null || evidence === null || !source.raw.includes(evidence)) return row;

  const monthDay = monthDayEvidence.exec(evidence.trim());
  if (!monthDay) return row;

  const date = monthDayDate(source.today, Number(monthDay[1]), Number(monthDay[2]));
  if (date === null) return row;

  return {
    ...row,
    date,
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

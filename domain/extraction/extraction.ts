import { extractionSchema, type ExtractedTransaction } from '../contracts';

export function parseExtraction(text: string) {
  const cleaned = text
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .trim()
    .replace(/^```(?:json)?\s*/, '')
    .replace(/\s*```$/, '');
  return extractionSchema.parse(JSON.parse(cleaned));
}

type EvidenceField = 'issuer' | 'merchant' | 'amount' | 'date' | 'time' | 'kind';

const evidenceFields: readonly EvidenceField[] = [
  'issuer',
  'merchant',
  'amount',
  'date',
  'time',
  'kind',
];

type MismatchCheck<Field extends EvidenceField> = (
  value: NonNullable<ExtractedTransaction[Field]>,
  evidence: string,
  raw: string,
) => boolean;

// A quoted CSV cell writes " as "": the value reads it once, the evidence keeps the source text.
function quotedTextMismatch(value: string, evidence: string): boolean {
  return !evidence.includes(value) && !evidence.replaceAll('""', '"').includes(value);
}

function amountMismatch(value: number, evidence: string, raw: string): boolean {
  // Compare complete numeric tokens: a decimal must not support either
  // its integer or fractional fragment, nor malformed thousands grouping.
  const numbers = [...evidence.matchAll(/[\d,.]+/g)].filter(
    match =>
      /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(match[0]) &&
      Number(match[0].replaceAll(',', '')) === value,
  );
  if (numbers.length === 0) return true;

  const sourceNumbers = new Map(
    [...raw.matchAll(/[\d,.]+/g)].map(match => [match.index, match[0]]),
  );

  // A copied excerpt can itself truncate a number. Match its occurrence
  // against the complete token at that exact position in the source.
  // Reject ambiguous copies: a matching time or another amount elsewhere
  // must not legitimize a truncated occurrence.
  for (let start = raw.indexOf(evidence); start >= 0; start = raw.indexOf(evidence, start + 1)) {
    if (!numbers.some(match => sourceNumbers.get(start + match.index) === match[0])) return true;
  }
  return false;
}

function dateMismatch(value: string, evidence: string): boolean {
  const parts = evidence.match(/\d+/g)?.map(Number);
  const expected = value.split('-').map(Number);
  return !parts || parts.length !== 3 || !expected.every((part, index) => part === parts[index]);
}

function kindMismatch(value: ExtractedTransaction['kind'], evidence: string): boolean {
  const refund = /취소|환불|refund|cancel/i.test(evidence);
  return (value === 'refund') !== refund;
}

const mismatchChecks: { readonly [Field in EvidenceField]: MismatchCheck<Field> } = {
  issuer: quotedTextMismatch,
  merchant: quotedTextMismatch,
  amount: amountMismatch,
  date: dateMismatch,
  time: (value, evidence) => !evidence.includes(value),
  kind: kindMismatch,
};

function evidenceIssue<Field extends EvidenceField>(
  field: Field,
  row: ExtractedTransaction,
  raw: string,
): string | null {
  const value = row[field];
  if (value === null) return `${field}:missing`;

  const evidence = row.evidence[field];
  if (!evidence || !raw.includes(evidence)) return `${field}:unsupported`;

  return mismatchChecks[field](value, evidence, raw) ? `${field}:mismatch` : null;
}

export function validateEvidence(row: ExtractedTransaction, raw: string): string[] {
  const issues = evidenceFields.flatMap(field => evidenceIssue(field, row, raw) ?? []);

  if (row.currency !== 'KRW') issues.push('currency:review');
  if (row.installments === null) issues.push('installments:missing');
  return issues;
}

// Never prefill a known unsupported model guess as if it were a source fact.
// The person can still supply missing facts from the original in the review UI.
export function prepareExtractionReview(row: ExtractedTransaction, raw: string) {
  // Formatting cleanup only: keep internal spaces, numbers and source wording.
  // Revalidate after trimming; this must not legitimize invented source facts.
  const reviewed = { ...row, evidence: { ...row.evidence } };

  for (const field of ['issuer', 'merchant', 'currency'] as const) {
    if (reviewed[field] !== null) reviewed[field] = reviewed[field].trim() || null;
  }

  for (const field of ['issuer', 'merchant', 'amount', 'date', 'time', 'kind'] as const) {
    if (reviewed.evidence[field] !== null)
      reviewed.evidence[field] = reviewed.evidence[field].trim() || null;
  }

  const issues = validateEvidence(reviewed, raw);

  for (const field of [
    'issuer',
    'merchant',
    'amount',
    'date',
    'time',
    'kind',
    'currency',
    'installments',
  ] as const) {
    if (issues.some(issue => issue.startsWith(field + ':'))) reviewed[field] = null;
  }

  return { ...reviewed, issues };
}

/** Bank account numbers run 10 to 14 digits; fewer keeps hyphenated dates such as 2026-10-21 intact. */
const accountDigitRange = { min: 10, max: 14 } as const;

function redactAccountNumber(candidate: string): string {
  const digitCount = candidate.replace(/\D/g, '').length;
  return digitCount >= accountDigitRange.min && digitCount <= accountDigitRange.max
    ? '[계좌번호]'
    : candidate;
}

export function redactIdentifiers(raw: string): string {
  return raw
    .replace(/\b01[016789][- ]?\d{3,4}[- ]?\d{4}\b/g, '[전화번호]')
    .replace(/\b\d{6}[- ]?[1-8]\d{6}\b/g, '[식별번호]')
    .replace(/(?:\d{4}[- ]?){3}\d{3,4}/g, '[카드번호]')
    .replace(/\b\d{2,6}(?:-\d{2,6}){2,3}\b/g, redactAccountNumber)
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[이메일]');
}

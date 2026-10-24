import { extractionSchema, type ExtractedTransaction } from '../contracts';

export function parseExtraction(text: string) {
  const cleaned = text
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .trim()
    .replace(/^```(?:json)?\s*/, '')
    .replace(/\s*```$/, '');
  return extractionSchema.parse(JSON.parse(cleaned));
}

export function validateEvidence(row: ExtractedTransaction, raw: string): string[] {
  const issues: string[] = [];

  for (const field of ['issuer', 'merchant', 'amount', 'date', 'time', 'kind'] as const) {
    const evidence = row.evidence[field];

    if (row[field] === null) {
      issues.push(`${field}:missing`);
      continue;
    }

    if (!evidence || !raw.includes(evidence)) {
      issues.push(`${field}:unsupported`);
      continue;
    }

    // A quoted CSV cell writes " as "": the value reads it once, the evidence keeps the source text.
    if (
      (field === 'issuer' || field === 'merchant') &&
      !evidence.includes(String(row[field])) &&
      !evidence.replaceAll('""', '"').includes(String(row[field]))
    )
      issues.push(`${field}:mismatch`);

    if (field === 'amount') {
      // Compare complete numeric tokens: a decimal must not support either
      // its integer or fractional fragment, nor malformed thousands grouping.
      const numbers = [...evidence.matchAll(/[\d,.]+/g)].filter(
        m =>
          /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(m[0]) &&
          Number(m[0].replaceAll(',', '')) === row.amount,
      );

      const sourceNumbers = new Map([...raw.matchAll(/[\d,.]+/g)].map(m => [m.index, m[0]]));
      let supported = numbers.length > 0;

      // A copied excerpt can itself truncate a number. Match its occurrence
      // against the complete token at that exact position in the source.
      // Reject ambiguous copies: a matching time or another amount elsewhere
      // must not legitimize a truncated occurrence.
      for (
        let start = raw.indexOf(evidence);
        start >= 0;
        start = raw.indexOf(evidence, start + 1)
      ) {
        if (!numbers.some(m => sourceNumbers.get(start + m.index) === m[0])) {
          supported = false;
          break;
        }
      }

      if (!supported) issues.push('amount:mismatch');
    }

    if (field === 'date') {
      const parts = evidence.match(/\d+/g)?.map(Number);
      const expected = row.date!.split('-').map(Number);
      if (!parts || parts.length !== 3 || !expected.every((n, i) => n === parts[i]))
        issues.push('date:mismatch');
    }

    if (field === 'time' && !evidence.includes(row.time!)) issues.push('time:mismatch');

    if (field === 'kind') {
      const refund = /취소|환불|refund|cancel/i.test(evidence);
      if ((row.kind === 'refund') !== refund) issues.push('kind:mismatch');
    }
  }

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
    if (reviewed[field] !== null) reviewed[field] = reviewed[field]!.trim() || null;
  }

  for (const field of ['issuer', 'merchant', 'amount', 'date', 'time', 'kind'] as const) {
    if (reviewed.evidence[field] !== null)
      reviewed.evidence[field] = reviewed.evidence[field]!.trim() || null;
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

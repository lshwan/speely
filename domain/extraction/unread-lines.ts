import type { CaptureExtraction } from './capture-reader';

/** A pasted line no read row came from, numbered within its section. */
export type UnreadLine = {
  readonly sectionIndex: number;
  readonly lineNumber: number;
  readonly text: string;
};

type ReadRow = CaptureExtraction[number];

type LineSpan = { readonly lineNumber: number; readonly start: number; readonly end: number };

const placedEvidenceFields = ['issuer', 'merchant', 'amount', 'date', 'time', 'kind'] as const;

/** A line without a digit ("[Web발신]", "삼성카드 승인") is a header, not a payment left unread. */
const mayHoldPayment = /\d/;

function lineSpans(section: string): LineSpan[] {
  const spans: LineSpan[] = [];
  let start = 0;
  for (const [index, line] of section.split('\n').entries()) {
    spans.push({ lineNumber: index + 1, start, end: start + line.length });
    start += line.length + 1;
  }
  return spans;
}

/**
 * Rows come back in line order. Each row claims the next line holding all its evidence,
 * or, for a payment written over several lines, every line from its first to its last evidence.
 */
function claimedLineNumbers(section: string, rows: readonly ReadRow[]): Set<number> {
  const lines = lineSpans(section);
  const claimed = new Set<number>();
  let nextLine = 0;

  for (const row of rows) {
    const searchFrom = lines[nextLine]?.start ?? section.length;
    const pieces = placedEvidenceFields.flatMap(field => {
      const piece = row.evidence[field];
      return piece !== null && section.includes(piece, searchFrom) ? [piece] : [];
    });
    if (!pieces.length) continue;

    const ownLine = lines.findIndex(
      (line, index) =>
        index >= nextLine &&
        pieces.every(piece => section.slice(line.start, line.end).includes(piece)),
    );
    const starts = pieces.map(piece => section.indexOf(piece, searchFrom));
    const first = ownLine >= 0 ? lines[ownLine].start : Math.min(...starts);
    const last =
      ownLine >= 0
        ? lines[ownLine].end
        : Math.max(...pieces.map((piece, index) => starts[index] + piece.length));

    const covered = lines.filter(line => line.end >= first && line.start <= last);
    for (const line of covered) claimed.add(line.lineNumber);
    nextLine = covered.at(-1)?.lineNumber ?? nextLine;
  }

  return claimed;
}

/** Lines of the read sections that may hold a payment but became no row, so a paste is accounted for line by line. */
export function unreadSourceLines(extraction: readonly ReadRow[]): UnreadLine[] {
  const sectionIndexes = [...new Set(extraction.map(row => row.sectionIndex))];

  return sectionIndexes.flatMap(sectionIndex => {
    const rows = extraction.filter(row => row.sectionIndex === sectionIndex);
    const section = rows[0].sourceExcerpt;
    const claimed = claimedLineNumbers(section, rows);

    return lineSpans(section)
      .map(line => ({
        sectionIndex,
        lineNumber: line.lineNumber,
        text: section.slice(line.start, line.end).trim(),
      }))
      .filter(line => !claimed.has(line.lineNumber) && mayHoldPayment.test(line.text));
  });
}

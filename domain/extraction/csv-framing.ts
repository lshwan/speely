import { extractionSectionCharacterLimit } from './import-limits';

// CSV structure only. Keep original record text for model evidence; no financial
// column names, issuers, amounts, dates or merchant meanings are interpreted.
type CellSpan = { readonly start: number; readonly end: number; readonly quoted: boolean };

type RecordText = { raw: string; cells: string[]; cellSpans: CellSpan[] };

/** A cell's place in the text, inside its quotes when it has them. */
function cellContent(text: string, start: number, end: number): CellSpan {
  const quoted = end - start >= 2 && text[start] === '"' && text[end - 1] === '"';
  return quoted ? { start: start + 1, end: end - 1, quoted } : { start, end, quoted };
}

export function records(text: string, delimiter = ','): RecordText[] {
  const output: RecordText[] = [];

  let start = 0,
    value = '',
    cells: string[] = [],
    cellSpans: CellSpan[] = [],
    quoted = false,
    closed = false;

  let index = text.startsWith('\uFEFF') ? 1 : 0;

  let cellStart = index;

  const field = (end: number) => {
    cells.push(value);
    cellSpans.push(cellContent(text, cellStart, end));
    value = '';
    closed = false;
    cellStart = end + 1;
  };

  const row = (cellEnd: number, end: number) => {
    field(cellEnd);
    output.push({ raw: text.slice(start, end), cells, cellSpans });
    cells = [];
    cellSpans = [];
    start = end;
    cellStart = end;
  };

  for (; index < text.length; index++) {
    const char = text[index];

    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          value += '"';
          index++;
        } else {
          quoted = false;
          closed = true;
        }
      } else value += char;

      continue;
    }

    if (char === delimiter) {
      field(index);
      continue;
    }

    if (char === '\n' || char === '\r') {
      const cellEnd = index;
      if (char === '\r' && text[index + 1] === '\n') index++;

      row(cellEnd, index + 1);
      continue;
    }

    if (closed) throw new Error('CSV 닫는 따옴표 뒤의 구분자를 확인해 주세요.');

    if (char === '"') {
      if (value) throw new Error('CSV 필드의 따옴표 위치를 확인해 주세요.');
      quoted = true;
    } else value += char;
  }

  if (quoted) throw new Error('CSV의 닫히지 않은 따옴표를 확인해 주세요.');
  if (start < text.length) row(text.length, text.length);
  return output;
}

const sectionDelimiters = Object.freeze([',', '\t']);

/** A cell of a framed section; `isLabel` for the cells of its label row. */
export type SectionCell = CellSpan & { readonly isLabel: boolean };

/** The cells of a label row (three or more labels without digits) and rows of as many cells, or undefined. */
function labelledCells(text: string, delimiter: string): SectionCell[] | undefined {
  let rows: RecordText[];
  try {
    rows = records(text, delimiter);
  } catch {
    // Text whose quotes do not frame cells is read as plain text.
    return undefined;
  }
  const [labels, ...values] = rows;
  if (
    !labels ||
    !values.length ||
    labels.cells.length < 3 ||
    labels.cells.some(label => !label.trim() || /\d/.test(label)) ||
    values.some(row => row.cells.length !== labels.cells.length)
  )
    return undefined;
  return rows.flatMap((row, rowIndex) =>
    row.cellSpans.map(cell => ({ ...cell, isLabel: rowIndex === 0 })),
  );
}

/** Every cell's span when the text is a framed CSV or TSV section (a label row, then rows of as many cells); otherwise undefined. */
export function delimitedSectionCells(text: string): SectionCell[] | undefined {
  for (const delimiter of sectionDelimiters) {
    const cells = labelledCells(text, delimiter);
    if (cells) return cells;
  }
  return undefined;
}

export function csvInputs(raw: string): string[] | undefined {
  const firstEnd = raw.indexOf('\n');
  if (firstEnd < 0) return;

  const first = raw.slice(0, firstEnd + 1);
  if (first.includes('\t') || !first.includes(',')) return;

  let head: RecordText[];

  try {
    head = records(first);
  } catch {
    return;
  }

  const labels = head[0]?.cells ?? [];
  if (
    head.length !== 1 ||
    labels.length < 3 ||
    labels.some(label => !label.trim() || /\d/.test(label))
  )
    return;

  const parsed = records(raw),
    header = parsed[0].raw;

  if (parsed.length < 2) return;

  if (parsed.slice(1).some(row => row.cells.length !== labels.length))
    throw new Error('CSV 열 제목과 각 행의 열 개수가 달라요. 파일을 확인해 주세요.');

  if (parsed.length - 1 > 40)
    throw new Error('한 번에 40묶음까지 읽을 수 있어요. 나눠서 가져와 주세요.');

  return parsed.slice(1).map(row => {
    const input = header + row.raw;
    if (input.length > extractionSectionCharacterLimit)
      throw new Error(
        'CSV 열 제목과 한 행이 600자를 넘어요. 불필요한 열을 제외하고 다시 가져와 주세요.',
      );
    return input;
  });
}

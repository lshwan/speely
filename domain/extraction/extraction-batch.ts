import { csvInputs } from './csv-framing';
import { extractionSectionCharacterLimit, importTextLimit } from './import-limits';

// Text boundaries only: no issuer, amount, merchant, or transaction parsing.
// Preserve every character so a partition never silently discards source text.
export function extractionSections(raw: string): string[] {
  if (!raw.trim() || raw.length > importTextLimit)
    throw new Error('원문은 1~12,000자로 입력하세요.');
  const paragraphs = raw.match(/[^]*?(?:\r?\n[ \t]*\r?\n|$)/g)?.filter(Boolean) ?? [];
  const sections: string[] = [];

  for (const paragraph of paragraphs) {
    if (paragraph.length <= extractionSectionCharacterLimit) {
      sections.push(paragraph);
      continue;
    }

    const lines = paragraph.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    let part = '';

    for (const line of lines) {
      if (line.length > extractionSectionCharacterLimit)
        throw new Error('600자가 넘는 한 줄이 있어요. 거래 사이에 줄바꿈을 넣어 주세요.');

      if (part && part.length + line.length > extractionSectionCharacterLimit) {
        sections.push(part);
        part = '';
      }

      part += line;
    }

    if (part) sections.push(part);
  }

  // Keep whitespace with an adjacent section instead of creating an empty job.
  const compact: string[] = [];

  for (const part of sections) {
    if (!part.trim() && compact.length) compact[compact.length - 1] += part;
    else compact.push(part);
  }

  if (compact.length > 1 && !compact[0].trim()) {
    compact[1] = compact[0] + compact[1];
    compact.shift();
  }

  if (compact.length > 40)
    throw new Error('한 번에 40묶음까지 읽을 수 있어요. 나눠서 가져와 주세요.');
  return compact;
}

// A copied TSV table needs its column labels in every model request. Only
// recognize structure here; the model still interprets all transaction fields.
export function extractionInputs(raw: string): string[] {
  if (!raw.trim() || raw.length > importTextLimit)
    throw new Error('원문은 1~12,000자로 입력하세요.');

  const csv = csvInputs(raw);
  if (csv) return csv;

  extractionSections(raw); // Validate the whole input before any inference.
  const paragraphs = raw.match(/[^]*?(?:\r?\n[ \t]*\r?\n|$)/g)?.filter(Boolean) ?? [];
  const inputs: string[] = [];
  let plain = '';

  const flush = () => {
    if (plain.trim()) inputs.push(...extractionSections(plain));
    else if (plain && inputs.length) inputs[inputs.length - 1] += plain;

    plain = '';
  };

  for (const paragraph of paragraphs) {
    const lines = paragraph.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    const first = lines.findIndex(line => line.trim().length > 0);
    const header = lines[first];
    const cells = header?.replace(/\r?\n$/, '').split('\t') ?? [];
    const rows = lines.slice(first + 1).filter(line => line.trim());

    const table =
      cells.length >= 3 &&
      cells.every(cell => cell.trim() && !/\d/.test(cell)) &&
      rows.length > 0 &&
      rows.every(
        line => line.replace(/\r?\n$/, '').split('\t').length === cells.length && /\d/.test(line),
      );

    if (!table) {
      plain += paragraph;
      continue;
    }

    flush();

    for (const row of rows) {
      const input = header + row;
      if (input.length > extractionSectionCharacterLimit)
        throw new Error(
          '표의 열 제목과 한 행이 600자를 넘어요. 불필요한 열을 제외하고 다시 가져와 주세요.',
        );
      inputs.push(input);
    }
  }

  flush();
  if (inputs.length > 40)
    throw new Error('한 번에 40묶음까지 읽을 수 있어요. 나눠서 가져와 주세요.');
  return inputs;
}

// Keep only position metadata in errors; source text stays in the caller's local state.
export class ExtractionSectionError extends Error {
  constructor(
    readonly sectionIndex: number,
    readonly sectionCount: number,
    message: string,
    readonly sourceErrorName?: string,
  ) {
    super(
      `${sectionIndex}/${sectionCount}번째 원문을 읽지 못했어요. 아직 등록된 내역은 없습니다. ${message}`,
    );
    this.name = 'ExtractionSectionError';
  }
}

export async function extractSections<T>(
  raw: string,
  read: (part: string) => Promise<T[]>,
  progress?: (index: number, total: number) => void,
) {
  const parts = extractionInputs(raw);
  const result: (T & { sourceExcerpt: string; sectionIndex: number; sectionCount: number })[] = [];

  for (const [index, part] of parts.entries()) {
    progress?.(index + 1, parts.length);

    try {
      const rows = await read(part);
      if (!rows.length) throw new Error('결제 내역을 찾지 못했어요.');
      result.push(
        ...rows.map(row => ({
          ...row,
          sourceExcerpt: part,
          sectionIndex: index + 1,
          sectionCount: parts.length,
        })),
      );
      if (result.length > 100) throw new Error('한 번에 100건까지 가져올 수 있어요.');
    } catch (error) {
      throw new ExtractionSectionError(
        index + 1,
        parts.length,
        error instanceof Error ? error.message : '원문을 확인하세요.',
        error instanceof Error ? error.name : undefined,
      );
    }
  }

  return result;
}

import type { IssuerInputPath } from '../../domain/extraction/issuer-support';
import type { CapturedRecord } from '../native/capture';
import type { ImportDraft } from '../offline/import-drafts';
import type { StatementPart } from './StatementPartPicker';

type ImportSource = 'paste' | 'file' | CapturedRecord['source'];

/** The parts of a statement too long for one import, and which one is being read. */
type FileParts = { parts: readonly StatementPart[]; table: boolean; selectedIndex: number };

/** What the import reads: a capture is fixed; pasted or file text can open its table review. */
export type SourceInput =
  | { type: 'capture'; capture: CapturedRecord }
  | { type: 'paste'; raw: string; tableReview: boolean }
  | { type: 'file'; raw: string; tableReview: boolean; fileParts: FileParts | null };

export function initialSourceInput(capture: CapturedRecord | undefined): SourceInput {
  if (capture) return { type: 'capture', capture };
  return { type: 'paste', raw: '', tableReview: false };
}

export function sourceText(input: SourceInput): string {
  switch (input.type) {
    case 'capture':
      return input.capture.raw;
    case 'paste':
    case 'file':
      return input.raw;
    default: {
      const unhandled: never = input;
      return unhandled;
    }
  }
}

export function importSourceOf(input: SourceInput): ImportSource {
  switch (input.type) {
    case 'capture':
      return input.capture.source;
    case 'paste':
    case 'file':
      return input.type;
    default: {
      const unhandled: never = input;
      return unhandled;
    }
  }
}

/**
 * The input path whose issuer status applies: a capture's channel, a file, or pasted (table) text.
 * Null while table review (column suggestion) is open: the extraction eval never scores it.
 */
export function issuerInputPathOf(input: SourceInput): IssuerInputPath | null {
  if (isTableReviewOpen(input)) return null;
  switch (input.type) {
    case 'capture':
      return input.capture.source;
    case 'paste':
      return 'table';
    case 'file':
      return 'file';
    default: {
      const unhandled: never = input;
      return unhandled;
    }
  }
}

export function isTableReviewOpen(input: SourceInput): boolean {
  return input.type !== 'capture' && input.tableReview;
}

export function pastedInput(raw: string): SourceInput {
  return { type: 'paste', raw, tableReview: false };
}

/** A file just read: its first part, with the part picker only when it split into several. */
export function readFileInput(parts: readonly StatementPart[], table: boolean): SourceInput {
  return {
    type: 'file',
    raw: parts[0].text,
    tableReview: table,
    fileParts: parts.length > 1 ? { parts, table, selectedIndex: 0 } : null,
  };
}

/** The file input moved to another of its parts, or undefined when there is no such part. */
export function selectedFilePartInput(input: SourceInput, index: number): SourceInput | undefined {
  if (input.type !== 'file' || !input.fileParts) return undefined;

  const part = input.fileParts.parts[index];
  if (!part) return undefined;

  return {
    type: 'file',
    raw: part.text,
    tableReview: input.fileParts.table,
    fileParts: { ...input.fileParts, selectedIndex: index },
  };
}

export function restoredDraftInput(draft: ImportDraft): SourceInput {
  const tableReview = draft.tableReview ?? false;
  switch (draft.source) {
    case 'paste':
      return { type: 'paste', raw: draft.raw, tableReview };
    case 'file':
      return { type: 'file', raw: draft.raw, tableReview, fileParts: null };
    default: {
      const unhandled: never = draft.source;
      return unhandled;
    }
  }
}

export function withTableReview(input: SourceInput, tableReview: boolean): SourceInput {
  if (input.type === 'capture') return input;
  return { ...input, tableReview };
}

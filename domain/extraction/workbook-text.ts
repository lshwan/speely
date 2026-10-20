import { read, utils, type CellObject, type WorkBook, type WorkSheet } from 'xlsx';
import { importTextLimit } from './import-limits';

export const workbookByteLimit = 2_000_000;

// Bounds the decoded text held in memory; a statement over one import's limit is chunked afterwards.
const workbookTextLimit = 1_000_000;

const maximumSheetCount = 20;

const maximumSheetRows = 5000;

const maximumSheetColumns = 64;

const maximumSheetCells = 100_000;

const zipSignature = [0x50, 0x4b, 0x03, 0x04] as const;

const oleSignature = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;

const endOfCentralDirectorySignature = 0x06054b50;

const endOfCentralDirectoryLength = 22;

const maximumZipCommentLength = 0xffff;

/** Byte offsets inside the ZIP end-of-central-directory record. */
const endOfCentralDirectoryField = Object.freeze({
  diskNumber: 4,
  centralDirectoryDisk: 6,
  entriesOnThisDisk: 8,
  entryCount: 10,
  centralDirectorySize: 12,
  centralDirectoryOffset: 16,
  commentLength: 20,
});

const centralDirectoryEntrySignature = 0x02014b50;

const centralDirectoryEntryLength = 46;

/** Byte offsets inside one ZIP central-directory entry. */
const centralDirectoryEntryField = Object.freeze({
  flags: 8,
  expandedSize: 24,
  nameLength: 28,
  extraLength: 30,
  commentLength: 32,
});

const encryptedEntryFlag = 1;

const maximumZipEntries = 500;

const maximumEntryExpandedBytes = 10_000_000;

const maximumTotalExpandedBytes = 20_000_000;

type CentralDirectory = { entryCount: number; start: number; end: number };

type DecodedSheet = { csv: string; decodedLength: number };

function rejectZipStructure(): never {
  throw new Error('엑셀 압축 구조가 너무 크거나 지원되지 않아요. 새 XLSX 사본을 사용해 주세요.');
}

function findEndOfCentralDirectory(view: DataView): number | undefined {
  const lastPossibleStart = view.byteLength - endOfCentralDirectoryLength;
  const firstPossibleStart = Math.max(0, lastPossibleStart - maximumZipCommentLength);

  for (let i = lastPossibleStart; i >= firstPossibleStart; i--) {
    const hasSignature = view.getUint32(i, true) === endOfCentralDirectorySignature;
    if (
      hasSignature &&
      i +
        endOfCentralDirectoryLength +
        view.getUint16(i + endOfCentralDirectoryField.commentLength, true) ===
        view.byteLength
    ) {
      return i;
    }
  }

  return undefined;
}

function readCentralDirectory(view: DataView, end: number): CentralDirectory {
  const uint16At = (offset: number) => view.getUint16(end + offset, true);
  const entryCount = uint16At(endOfCentralDirectoryField.entryCount);
  const size = view.getUint32(end + endOfCentralDirectoryField.centralDirectorySize, true);
  const start = view.getUint32(end + endOfCentralDirectoryField.centralDirectoryOffset, true);

  const spansDisks =
    uint16At(endOfCentralDirectoryField.diskNumber) !== 0 ||
    uint16At(endOfCentralDirectoryField.centralDirectoryDisk) !== 0 ||
    entryCount !== uint16At(endOfCentralDirectoryField.entriesOnThisDisk);
  if (spansDisks || entryCount > maximumZipEntries || start + size !== end) rejectZipStructure();

  return { entryCount, start, end };
}

function checkCentralDirectoryEntries(
  view: DataView,
  { entryCount, start, end }: CentralDirectory,
): void {
  const uint16At = (entryOffset: number, fieldOffset: number) =>
    view.getUint16(entryOffset + fieldOffset, true);
  let offset = start;
  let totalExpandedBytes = 0;

  for (let i = 0; i < entryCount; i++) {
    const hasEntry =
      offset + centralDirectoryEntryLength <= end &&
      view.getUint32(offset, true) === centralDirectoryEntrySignature;
    if (!hasEntry) rejectZipStructure();
    if (uint16At(offset, centralDirectoryEntryField.flags) & encryptedEntryFlag)
      rejectZipStructure();

    const expandedBytes = view.getUint32(offset + centralDirectoryEntryField.expandedSize, true);
    totalExpandedBytes += expandedBytes;
    if (
      expandedBytes > maximumEntryExpandedBytes ||
      totalExpandedBytes > maximumTotalExpandedBytes
    ) {
      rejectZipStructure();
    }

    offset +=
      centralDirectoryEntryLength +
      uint16At(offset, centralDirectoryEntryField.nameLength) +
      uint16At(offset, centralDirectoryEntryField.extraLength) +
      uint16At(offset, centralDirectoryEntryField.commentLength);
  }

  if (offset !== end) rejectZipStructure();
}

/** Rejects ZIP archives whose directory claims more, or bigger, entries than a statement needs. */
function checkZipDirectory(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = findEndOfCentralDirectory(view);
  if (end === undefined) rejectZipStructure();

  checkCentralDirectoryEntries(view, readCentralDirectory(view, end));
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return signature.every((signatureByte, index) => bytes[index] === signatureByte);
}

function readWorkbook(buffer: ArrayBuffer): WorkBook {
  try {
    return read(buffer, {
      type: 'array',
      cellHTML: false,
      cellFormula: true,
      cellText: true,
      bookVBA: false,
      nodim: true,
    });
  } catch {
    throw new Error('엑셀 파일을 읽지 못했어요. 암호를 해제한 사본이나 복사한 표를 사용해 주세요.');
  }
}

function quotedCellText(cell: CellObject | undefined): string {
  if (cell?.t === 'e' || (cell?.f && cell.v === undefined)) {
    throw new Error(
      '오류 또는 계산 결과가 없는 셀이 있어요. 엑셀에서 확인한 사본을 사용해 주세요.',
    );
  }

  const text = cell ? String(cell.w ?? cell.v ?? '') : '';
  return '"' + text.replaceAll('"', '""') + '"';
}

/** One sheet as CSV, failing as soon as the workbook's decoded text passes its limit. */
function decodeSheet(
  sheet: WorkSheet,
  reference: string,
  decodedLengthSoFar: number,
): DecodedSheet {
  const range = utils.decode_range(reference);
  const rowCount = range.e.r - range.s.r + 1;
  const columnCount = range.e.c - range.s.c + 1;
  if (
    rowCount > maximumSheetRows ||
    columnCount > maximumSheetColumns ||
    rowCount * columnCount > maximumSheetCells
  ) {
    throw new Error('표가 너무 커요. 필요한 범위를 나눠서 가져오세요.');
  }

  const lines: string[] = [];
  let decodedLength = decodedLengthSoFar;
  for (let row = range.s.r; row <= range.e.r; row++) {
    const cells: string[] = [];
    for (let column = range.s.c; column <= range.e.c; column++) {
      const cell: CellObject | undefined = sheet[utils.encode_col(column) + utils.encode_row(row)];
      cells.push(quotedCellText(cell));
    }

    const line = cells.join(',');
    decodedLength += line.length + 1;
    if (decodedLength > workbookTextLimit) {
      throw new Error('엑셀 내용이 너무 커요. 필요한 범위를 나눠서 가져오세요.');
    }
    lines.push(line);
  }

  return { csv: lines.join('\n'), decodedLength };
}

/** The whole workbook as one import's text; cells stay source material, no issuer fields are mapped. */
export function decodeWorkbookText(buffer: ArrayBuffer): string {
  const text = decodeWorkbookSheets(buffer).join('\n\n');
  if (!text || text.length > importTextLimit) {
    throw new Error('엑셀 내용이 12,000자를 넘거나 비어 있어요. 필요한 범위를 나눠서 가져오세요.');
  }

  return text;
}

/** Each non-empty sheet as CSV text, in workbook order, without the single-import length limit. */
export function decodeWorkbookSheets(buffer: ArrayBuffer): string[] {
  if (buffer.byteLength > workbookByteLimit) throw new Error('2MB 이하의 엑셀 파일을 선택하세요.');

  const bytes = new Uint8Array(buffer);
  const isZip = startsWith(bytes, zipSignature);
  if (!isZip && !startsWith(bytes, oleSignature)) {
    throw new Error('이 엑셀 형식을 읽을 수 없어요. XLSX로 저장하거나 표를 복사해 주세요.');
  }
  if (isZip) checkZipDirectory(bytes);

  const workbook = readWorkbook(buffer);
  if (workbook.SheetNames.length > maximumSheetCount) {
    throw new Error('시트가 너무 많아요. 필요한 시트만 별도 파일로 저장해 주세요.');
  }

  const sheets: string[] = [];
  let decodedLength = 0;
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const reference = sheet?.['!ref'];
    if (!sheet || !reference) continue;

    const decoded = decodeSheet(sheet, reference, decodedLength);
    decodedLength = decoded.decodedLength;
    sheets.push(decoded.csv);
  }

  if (!sheets.length) throw new Error('엑셀에 읽을 내용이 없어요. 필요한 표를 복사해 주세요.');
  return sheets;
}

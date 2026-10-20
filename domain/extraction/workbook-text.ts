import { read, utils } from 'xlsx';
import { importTextLimit } from './import-limits';

export const workbookByteLimit = 2_000_000;
// Bounds the decoded text held in memory; a statement over one import's limit is chunked afterwards.
const workbookTextLimit = 1_000_000;
function checkZipDirectory(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const reject = () => {
    throw new Error('엑셀 압축 구조가 너무 크거나 지원되지 않아요. 새 XLSX 사본을 사용해 주세요.');
  };
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (
      view.getUint32(i, true) === 0x06054b50 &&
      i + 22 + view.getUint16(i + 20, true) === bytes.length
    ) {
      end = i;
      break;
    }
  }
  if (end < 0) return reject();
  const entries = view.getUint16(end + 10, true),
    size = view.getUint32(end + 12, true),
    start = view.getUint32(end + 16, true);
  if (
    view.getUint16(end + 4, true) ||
    view.getUint16(end + 6, true) ||
    entries !== view.getUint16(end + 8, true) ||
    entries > 500 ||
    start + size !== end
  )
    return reject();
  let offset = start,
    total = 0;
  for (let i = 0; i < entries; i++) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) return reject();
    if (view.getUint16(offset + 8, true) & 1) return reject();
    const expanded = view.getUint32(offset + 24, true);
    total += expanded;
    if (expanded > 10_000_000 || total > 20_000_000) return reject();
    offset +=
      46 +
      view.getUint16(offset + 28, true) +
      view.getUint16(offset + 30, true) +
      view.getUint16(offset + 32, true);
  }
  if (offset !== end) return reject();
}
// This decodes a container, not card transactions. All cells remain source
// material for the local model and review; no issuer-specific fields are mapped.
export function decodeWorkbookText(buffer: ArrayBuffer): string {
  const text = decodeWorkbookSheets(buffer).join('\n\n');
  if (!text || text.length > importTextLimit)
    throw new Error('엑셀 내용이 12,000자를 넘거나 비어 있어요. 필요한 범위를 나눠서 가져오세요.');
  return text;
}

/** Each non-empty sheet as CSV text, in workbook order, without the single-import length limit. */
export function decodeWorkbookSheets(buffer: ArrayBuffer): string[] {
  if (buffer.byteLength > workbookByteLimit) throw new Error('2MB 이하의 엑셀 파일을 선택하세요.');
  const bytes = new Uint8Array(buffer);
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4;
  const ole = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((b, i) => bytes[i] === b);
  if (!zip && !ole)
    throw new Error('이 엑셀 형식을 읽을 수 없어요. XLSX로 저장하거나 표를 복사해 주세요.');
  if (zip) checkZipDirectory(bytes);
  let book;
  try {
    book = read(buffer, {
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
  if (book.SheetNames.length > 20)
    throw new Error('시트가 너무 많아요. 필요한 시트만 별도 파일로 저장해 주세요.');
  const sheets: string[] = [];
  let length = 0;
  for (const name of book.SheetNames) {
    const sheet = book.Sheets[name];
    if (!sheet?.['!ref']) continue;
    const range = utils.decode_range(sheet['!ref']);
    const rows = range.e.r - range.s.r + 1,
      cols = range.e.c - range.s.c + 1;
    if (rows > 5000 || cols > 64 || rows * cols > 100000)
      throw new Error('표가 너무 커요. 필요한 범위를 나눠서 가져오세요.');
    const lines: string[] = [];
    for (let r = range.s.r; r <= range.e.r; r++) {
      const values: string[] = [];
      for (let c = range.s.c; c <= range.e.c; c++) {
        const cell = sheet[utils.encode_cell({ r, c })];
        if (cell?.t === 'e' || (cell?.f && cell.v === undefined))
          throw new Error(
            '오류 또는 계산 결과가 없는 셀이 있어요. 엑셀에서 확인한 사본을 사용해 주세요.',
          );
        const value = cell ? String(cell.w ?? cell.v ?? '') : '';
        values.push('"' + value.replaceAll('"', '""') + '"');
      }
      const line = values.join(',');
      length += line.length + 1;
      if (length > workbookTextLimit)
        throw new Error('엑셀 내용이 너무 커요. 필요한 범위를 나눠서 가져오세요.');
      lines.push(line);
    }
    sheets.push(lines.join('\n'));
  }
  if (!sheets.length) throw new Error('엑셀에 읽을 내용이 없어요. 필요한 표를 복사해 주세요.');
  return sheets;
}

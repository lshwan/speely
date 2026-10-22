import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { utils, write } from 'xlsx';
import { decodeWorkbookText } from '../../../domain/extraction/workbook-text';

/** The rows an XLSX statement carries around its two purchases (테스트식당 9,000원 and 다정카페 5,000원). */
export type WorkbookRows =
  | 'purchases-only'
  | 'hundred-rows-before'
  | 'hundred-blank-rows-before'
  | 'twenty-four-coffee-rows-after';

export type TextEncoding = 'utf8' | 'utf16le';

/** A synthetic card file the test picks in the Files app; every kind reads as 14,000원 in two purchases unless it says otherwise. */
export type SyntheticCardFile =
  | { type: 'text'; encoding: TextEncoding }
  | { type: 'csv' }
  /** Three tab-separated rows whose second names no kind of merchant, so the synthetic Jev finds no payment in section 2 of 3. */
  | { type: 'unreadable-row' }
  | { type: 'xlsx'; rows: WorkbookRows };

export type WrittenCardFile = {
  path: string;
  raw: string;
  sha256: string;
  encoding: string;
  bytesSha256: string;
};

function seoulToday(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
}

function leadingWorkbookRows(rows: WorkbookRows, date: string): unknown[][] {
  switch (rows) {
    case 'hundred-rows-before':
      return Array.from({ length: 100 }, (_, i) => [`앞쪽 거래 ${i + 1}`, 1000, date, 1000]);
    case 'hundred-blank-rows-before':
      return Array.from({ length: 100 }, () => [null, null, null, null]);
    case 'purchases-only':
    case 'twenty-four-coffee-rows-after':
      return [];
    default: {
      const unhandled: never = rows;
      throw new Error(`Unknown workbook rows ${String(unhandled)}`);
    }
  }
}

function trailingWorkbookRows(rows: WorkbookRows, date: string): unknown[][] {
  if (rows !== 'twenty-four-coffee-rows-after') return [];
  return Array.from({ length: 24 }, (_, i) => [`중지시험 ${i + 1}호 커피전문점`, 1000, date, 1000]);
}

function workbookBytes(rows: WorkbookRows, date: string): Buffer {
  const book = utils.book_new();
  utils.book_append_sheet(
    book,
    utils.aoa_to_sheet([
      ['가맹점', '결제원금', '거래일자', '이용금액'],
      ...leadingWorkbookRows(rows, date),
      ['테스트식당', 3000, date, 9000],
      ['다정카페', 1000, date, 5000],
      ...trailingWorkbookRows(rows, date),
      ['합계', 4000, null, 14000],
    ]),
    '내역',
  );
  return write(book, { type: 'buffer', bookType: 'xlsx' });
}

function textFile(
  file: Exclude<SyntheticCardFile, { type: 'xlsx' }>,
  date: string,
): { name: string; raw: string } {
  switch (file.type) {
    case 'text':
      return {
        name: 'speely-synthetic-card.txt',
        raw: `삼성카드 승인 9,000원 KRW 테스트식당 ${date} 12:30 일시불\n\n삼성카드 승인 5,000원 KRW 다정카페 ${date} 10:20 일시불`,
      };
    case 'csv':
      return {
        name: 'speely-synthetic-card.csv',
        raw: `카드사,가맹점,금액,날짜,시간,구분,할부,통화\r\n삼성카드,테스트식당,"9,000원",${date},12:30,승인,일시불,KRW\r\n삼성카드,다정카페,"5,000원",${date},10:20,승인,일시불,KRW`,
      };
    case 'unreadable-row':
      return {
        name: 'speely-synthetic-card.txt',
        raw: [
          '금액\t가맹점\t날짜\t시간\t카드사\t구분\t할부\t통화',
          `5,000원\t다정카페\t${date}\t10:20\t삼성카드\t승인\t일시불\tKRW`,
          `9,000원\t합성가맹\t${date}\t12:30\t삼성카드\t승인\t일시불\tKRW`,
          `2,000원\t테스트식당\t${date}\t13:00\t삼성카드\t부분취소\t일시불\tKRW`,
        ].join('\n'),
      };
    default: {
      const unhandled: never = file;
      throw new Error(`Unknown card file ${JSON.stringify(unhandled)}`);
    }
  }
}

const utf16ByteOrderMark = Buffer.from([0xff, 0xfe]);

function encodedText(raw: string, encoding: TextEncoding): Buffer {
  return encoding === 'utf16le'
    ? Buffer.concat([utf16ByteOrderMark, Buffer.from(raw, 'utf16le')])
    : Buffer.from(raw);
}

function sha256(contents: string | Buffer): string {
  return createHash('sha256').update(contents).digest('hex');
}

/** Writes the file into the folder the document picker shows, and returns what the app should read from it. */
export async function writeSyntheticCardFile(
  directory: string,
  file: SyntheticCardFile,
): Promise<WrittenCardFile> {
  await mkdir(directory, { recursive: true });
  const date = seoulToday();

  if (file.type === 'xlsx') {
    const bytes = workbookBytes(file.rows, date);
    const path = resolve(directory, 'speely-synthetic-card.xlsx');
    await writeFile(path, bytes);
    const raw = decodeWorkbookText(Uint8Array.from(bytes).buffer);
    return { path, raw, sha256: sha256(raw), encoding: 'xlsx', bytesSha256: sha256(bytes) };
  }

  const { name, raw } = textFile(file, date);
  const encoding = file.type === 'text' ? file.encoding : 'utf8';
  const path = resolve(directory, name);
  const bytes = encodedText(raw, encoding);
  await writeFile(path, bytes);
  return { path, raw, sha256: sha256(raw), encoding, bytesSha256: sha256(bytes) };
}

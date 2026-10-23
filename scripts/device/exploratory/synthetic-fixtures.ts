import * as XLSX from 'xlsx';
import * as codepages from 'xlsx/dist/cpexcel.full';

/** One file a user might import, written into the blind workspace and pushed to the phone. */
export type FixtureFile = { name: string; description: string; bytes: Uint8Array };

const eucKrCodePage = 949;

const dayMs = 24 * 60 * 60 * 1000;

/** `YYYY-MM-DD`, `days` before `today` (also `YYYY-MM-DD`). */
function daysBefore(today: string, days: number): string {
  return new Date(Date.parse(`${today}T00:00:00Z`) - days * dayMs).toISOString().slice(0, 10);
}

function monthDay(date: string): string {
  return `${date.slice(5, 7)}/${date.slice(8, 10)}`;
}

function notificationTexts(today: string): string {
  const day = (days: number) => monthDay(daysBefore(today, days));
  return [
    `[Web발신] 삼성카드 승인 홍*동 12,500원 일시불 ${day(1)} 12:34 행복식당 누적 1,234,567원`,
    `[Web발신] 삼성카드 승인 홍*동 12,500원 일시불 ${day(1)} 12:34 행복식당 누적 1,234,567원`,
    `신한카드(9999)승인 김*수 4,800원 ${day(2)} 08:05 ☕️모모카페 🥐`,
    `현대카드 취소 -45,000원 ${day(2)} 19:20 성수마트 😢`,
    `KB국민카드 approved KRW 999,999,999원 ${day(3)} 23:59 BIG SHOP 💎💎💎`,
    `KB국민카드 approved KRW 9,999,999,999원 ${day(3)} 23:59 HUGE SHOP`,
    `롯데카드 승인 0원 ${day(4)} 00:00 무료택시`,
    `하나카드 승인 1원 ${day(4)} 00:01 커피 한 모금 COFFEE`,
    `우리카드 승인 15,000원 3개월 할부 ${day(5)} 14:00 우리동네 식당 & CAFE "본점"`,
    `NH카드 승인 7,700원 2026-02-30 25:61 존재하지않는날짜 마트`,
    `BC카드 승인 USD 12.99 ${day(6)} 03:10 NETFLIX.COM`,
    `삼성카드 승인 3,300원 ${day(6)} 09:00 ${'아주긴가맹점이름'.repeat(20)} 카페`,
    '',
  ].join('\n');
}

const statementHeader = ['이용일', '가맹점명', '이용금액', '카드사'] as const;

function statementRows(today: string): ReadonlyArray<ReadonlyArray<string | number>> {
  const date = (days: number) => daysBefore(today, days);
  return [
    [date(1), '행복식당', 12500, '삼성카드'],
    [date(1), '행복식당', 12500, '삼성카드'],
    [date(2), '☕️모모카페', 4800, '신한카드'],
    [date(2), '성수마트', -45000, '현대카드'],
    [date(3), 'BIG SHOP 💎', 999999999, 'KB국민카드'],
    [date(3), 'HUGE SHOP', 9999999999, 'KB국민카드'],
    [date(4), '무료택시', 0, '롯데카드'],
    [date(5), 'Corner CAFE, "Seoul"', 6100, '우리카드'],
    [date(6), '줄바꿈\n식당', 8000, '하나카드'],
  ];
}

function csvField(field: string | number): string {
  const text = String(field);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function statementCsv(today: string): string {
  const lines = [statementHeader, ...statementRows(today)].map(row => row.map(csvField).join(','));
  return `${[...lines, '', '합계,,1010969800,'].join('\r\n')}\r\n`;
}

function utf16LittleEndianWithMark(text: string): Uint8Array {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes.set([0xff, 0xfe]);
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    bytes[2 + i * 2] = unit & 0xff;
    bytes[3 + i * 2] = unit >> 8;
  }
  return bytes;
}

function statementWorkbook(today: string): Uint8Array {
  const workbook = XLSX.utils.book_new();
  const summary = XLSX.utils.aoa_to_sheet([
    ['카드 이용대금 명세서'],
    ['결제 예정 금액', 1010969800],
    [],
    [...statementHeader],
    ...statementRows(today).map(row => [...row]),
  ]);
  XLSX.utils.book_append_sheet(workbook, summary, '이용내역');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['빈 시트']]), 'Sheet2 😀');
  return new Uint8Array(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }));
}

const encoder = new TextEncoder();

/** EUC-KR has no emoji, so they are left out of this copy. */
function eucKrBytes(text: string): Uint8Array {
  // The ESM build exports the encoder as `utils` beside `cptable`, which its type declarations leave out.
  const utils: unknown = Reflect.get(codepages, 'utils');
  if (
    typeof utils !== 'object' ||
    utils === null ||
    !('encode' in utils) ||
    typeof utils.encode !== 'function'
  )
    throw new Error('the codepage encoder is missing from xlsx/dist/cpexcel.full');
  const encoded: unknown = utils.encode(
    eucKrCodePage,
    text.replaceAll(/\p{Extended_Pictographic}|\uFE0F/gu, ''),
  );
  if (!Array.isArray(encoded) && !(encoded instanceof Uint8Array))
    throw new Error('the EUC-KR encoder returned text, not bytes');
  return Uint8Array.from(encoded, byte => Number(byte));
}

/** Odd but plausible card texts and statements, all invented: mixed Korean and English, emoji, extreme and negative amounts, duplicates and four encodings. */
export function syntheticFixtures(today: string): ReadonlyArray<FixtureFile> {
  const csv = statementCsv(today);
  return [
    {
      name: 'card-notifications.txt',
      description: 'card payment notification texts, one per line, to paste',
      bytes: encoder.encode(notificationTexts(today)),
    },
    {
      name: 'statement-utf8.csv',
      description: 'a card statement as CSV (UTF-8)',
      bytes: encoder.encode(csv),
    },
    {
      name: 'statement-utf8-bom.csv',
      description: 'the same statement, UTF-8 with a byte-order mark',
      bytes: encoder.encode(`﻿${csv}`),
    },
    {
      name: 'statement-utf16.csv',
      description: 'the same statement, UTF-16',
      bytes: utf16LittleEndianWithMark(csv),
    },
    {
      name: 'statement-euc-kr.csv',
      description: 'the same statement in the older Korean encoding (EUC-KR)',
      bytes: eucKrBytes(csv),
    },
    {
      name: 'statement.xlsx',
      description: 'a card statement as an Excel workbook, with a summary above the table',
      bytes: statementWorkbook(today),
    },
  ];
}

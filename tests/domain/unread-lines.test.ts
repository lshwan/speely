import { expect, it } from 'vitest';
import type { CaptureExtraction } from '../../domain/extraction/capture-reader';
import { unreadSourceLines } from '../../domain/extraction/unread-lines';

type ReadRow = CaptureExtraction[number];

function readRow(section: string, values: { merchant: string; amount: string; date: string }) {
  const row: ReadRow = {
    issuer: null,
    merchant: values.merchant,
    amount: Number(values.amount.replace(/\D/g, '')),
    currency: 'KRW',
    date: null,
    time: null,
    kind: 'purchase',
    installments: 1,
    category: '기타',
    evidence: {
      issuer: null,
      merchant: values.merchant,
      amount: values.amount,
      date: values.date,
      time: null,
      kind: '승인',
    },
    issues: [],
    sourceExcerpt: section,
    sectionIndex: 1,
    sectionCount: 1,
  };
  return row;
}

const lines = [
  '[Web발신] 삼성카드 승인 홍*동 12,500원 일시불 12/04 12:34 행복식당',
  '[Web발신] 삼성카드 승인 홍*동 12,500원 일시불 12/04 12:34 행복식당',
  '[Web발신] 신한카드 승인 홍*동 4,800원 일시불 12/04 08:05 모모카페',
  '[Web발신] 신한카드 승인 홍*동 9,999,999,999원 일시불 12/03 10:00 큰가게',
  '[Web발신] 신한카드 승인 홍*동 0원 일시불 12/03 11:00 공짜가게',
];
const section = lines.join('\n');

it('lists each pasted line that may hold a payment but became no row, repeats placed in order', () => {
  const rows = [
    readRow(section, { merchant: '행복식당', amount: '12,500원', date: '12/04' }),
    readRow(section, { merchant: '모모카페', amount: '4,800원', date: '12/04' }),
  ];

  expect(unreadSourceLines(rows)).toEqual([
    { sectionIndex: 1, lineNumber: 2, text: lines[1] },
    { sectionIndex: 1, lineNumber: 4, text: lines[3] },
    { sectionIndex: 1, lineNumber: 5, text: lines[4] },
  ]);
  expect(unreadSourceLines([rows[0], rows[0], rows[1]]).map(line => line.lineNumber)).toEqual([
    4, 5,
  ]);
});

it('counts a payment written over several lines as read from its issuer line on, and no header line as unread', () => {
  const message = [
    '[Web발신]',
    '삼성카드(1234)승인 홍*동',
    '12,500원 일시불',
    '12/04 12:34 행복식당',
    '누적 1,234,000원',
  ].join('\n');
  const read = readRow(message, { merchant: '행복식당', amount: '12,500원', date: '12/04' });
  const rows = [
    { ...read, issuer: '삼성카드', evidence: { ...read.evidence, issuer: '삼성카드' } },
  ];

  expect(unreadSourceLines(rows)).toEqual([
    { sectionIndex: 1, lineNumber: 5, text: '누적 1,234,000원' },
  ]);
});

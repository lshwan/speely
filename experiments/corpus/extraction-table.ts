// Synthetic copied table; no claim of compatibility with an issuer export.
export const tableExpected = [
  { merchant: '다정카페', amount: 5000, date: '2026-09-07', kind: 'purchase' },
  { merchant: '테스트식당', amount: 9000, date: '2026-09-08', kind: 'purchase' },
  { merchant: '테스트식당', amount: 2000, date: '2026-09-09', kind: 'refund' },
];
const note = '이 문장은 합성 시험용 비고이며 추가 결제 내역이 아닙니다. '.repeat(7);
export const tableRaw =
  '금액\t가맹점\t날짜\t시간\t카드사\t구분\t할부\t통화\t비고\n' +
  tableExpected
    .map(
      row =>
        `${row.amount.toLocaleString('en-US')}원\t${row.merchant}\t${row.date}\t12:30\t삼성카드\t${row.kind === 'refund' ? '부분취소' : '승인'}\t일시불\tKRW\t${note}`,
    )
    .join('\n');

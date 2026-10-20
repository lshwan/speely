import { mkdir, writeFile } from 'node:fs/promises';
import { utils, write, read } from 'xlsx';
import assert from 'node:assert/strict';
import { decodeWorkbookText } from '../../domain/extraction/workbook-text';
import { confirmedTableExtraction } from '../../domain/extraction/table-import';

// Only synthetic merchants and amounts. No account, model or network access.
const date =
  process.argv[2] ??
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

if (
  !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
  !Number.isFinite(Date.parse(date)) ||
  new Date(date).toISOString().slice(0, 10) !== date
)
  throw new Error('날짜는 실제 달력의 YYYY-MM-DD 형식이어야 합니다.');

const cells = [
  ['가맹점', '결제원금', '거래일자', '이용금액'],
  ['테스트식당', 3000, date, 9000],
  ['다정카페', 1000, date, 5000],
  ['합계', 4000, null, 14000],
];

const book = utils.book_new();

utils.book_append_sheet(book, utils.aoa_to_sheet(cells), '합성 사용 내역');

const bytes = write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

const reread = read(bytes, { type: 'buffer' });

assert.deepEqual(
  utils.sheet_to_json(reread.Sheets[reread.SheetNames[0]], { header: 1, defval: null }),
  cells,
);

const raw = decodeWorkbookText(Uint8Array.from(bytes).buffer);

const transactions = confirmedTableExtraction(
  raw,
  0,
  { merchantColumn: 1, amountColumn: 4, dateColumn: 3 },
  '',
  [1, 2],
  { issuer: '시험카드', kind: 'purchase', installments: 1 },
);

assert.equal(transactions.length, 2);

assert.equal(
  transactions.reduce((total, row) => total + (row.amount ?? 0), 0),
  14000,
);

assert.ok(transactions.every(row => row.date === date));

await mkdir('reports', { recursive: true });

await writeFile('reports/speely-usability-synthetic.xlsx', bytes);

console.log(
  `합성 엑셀 생성: reports/speely-usability-synthetic.xlsx · ${date} · 2건 · 이용금액 14,000원 (결제원금 4,000원)`,
);

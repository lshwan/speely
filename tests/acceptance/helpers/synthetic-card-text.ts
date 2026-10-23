import { utils, write } from 'xlsx';
import type { TransactionInput } from '../../../domain/contracts';

// Synthetic card payments, the only card text the acceptance suite sends to the deployment's real Jev. Each merchant
// names its kind plainly, so the category is not in doubt for the real Jev, nor for the synthetic one a local
// verification server uses (scripts/device/synthetic-jev.ts reads 카페, 택시 and 마트 by rule).

export type SyntheticCardRow = {
  merchant: string;
  amountWon: number;
  date: string;
  time: string;
  category: TransactionInput['category'];
};

// The extraction offers Jev only issuer names it knows (domain/extraction/jev-extraction.ts); the payments stay synthetic.
const issuer = '신한카드';

/** Three payments on one Seoul date. */
export function cardRows(date: string): SyntheticCardRow[] {
  return [
    { merchant: '역삼카페', amountWon: 5600, date, time: '08:40', category: '카페' },
    { merchant: '서울택시', amountWon: 13400, date, time: '23:10', category: '교통' },
    { merchant: '성수마트', amountWon: 32000, date, time: '18:20', category: '장보기' },
  ];
}

function cardMessage(row: SyntheticCardRow): string {
  return `[${issuer}] 승인 ${row.amountWon.toLocaleString('ko-KR')}원 ${row.date} ${row.time} ${row.merchant}`;
}

/** The payments as card messages, the first two in one paragraph and the rest in the next: two sections to read. */
export function cardMessages(rows: readonly SyntheticCardRow[]): string {
  const [first, second, ...rest] = rows.map(cardMessage);
  return [[first, second].join('\n'), rest.join('\n')].join('\n\n');
}

/** A card-company style workbook: a title row and a blank row above the labels, and an extra column. */
export function cardWorkbook(rows: readonly SyntheticCardRow[]): Buffer {
  const sheet = utils.aoa_to_sheet([
    ['시험 카드 이용내역'],
    [],
    ['이용일자', '이용가맹점', '이용금액', '승인번호'],
    ...rows.map((row, index) => [row.date, row.merchant, row.amountWon, `A${1000 + index}`]),
  ]);
  const book = utils.book_new();
  utils.book_append_sheet(book, sheet, '이용내역');
  const bytes: unknown = write(book, { type: 'buffer', bookType: 'xlsx' });
  if (!Buffer.isBuffer(bytes)) throw new Error('xlsx did not write a buffer');
  return bytes;
}

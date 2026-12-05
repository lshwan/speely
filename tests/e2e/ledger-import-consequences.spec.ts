import { test, expect, type Page } from '@playwright/test';
import { utils, write } from 'xlsx';
import { z } from 'zod';
import { extractedRow, routeJevExtraction } from './helpers/jev-extraction';
import { confirmReview } from './helpers/ledger-actions';
import {
  joinLedger,
  multiContextTimeoutMs,
  newProjectContext,
  openLedger,
  registerSyntheticAccount,
} from './helpers/ledger-accounts';
import {
  expectLedgerViews,
  importedRow,
  openAppPage,
  seoulToday,
  type Category,
  type LedgerRow,
} from './helpers/ledger-views';

const today = seoulToday();

const suggestionRequestSchema = z.object({ merchants: z.array(z.string()) });

type CardLine = { merchant: string; amountWon: number; time: string; category: Category };

const cardLines: ReadonlyArray<CardLine> = [
  { merchant: '합성택시', amountWon: 9000, time: '08:10', category: '교통' },
  { merchant: '합성베이커리', amountWon: 6400, time: '12:30', category: '식비' },
  { merchant: '합성서점', amountWon: 15000, time: '19:45', category: '문화' },
];

function cardText(lines: ReadonlyArray<CardLine>): string {
  return lines
    .map(
      line =>
        `합성카드 승인 ${line.amountWon.toLocaleString('ko-KR')}원 ${today} ${line.time} ${line.merchant}`,
    )
    .join('\n');
}

/** Stubs Jev: extraction reads `lines` back with exact evidence, and category suggestions answer per merchant. */
async function routeJev(page: Page, lines: ReadonlyArray<CardLine>): Promise<void> {
  await routeJevExtraction(page, () => ({
    status: 200,
    transactions: lines.map(line =>
      extractedRow({
        issuer: '합성카드',
        merchant: line.merchant,
        amount: line.amountWon,
        amountText: `${line.amountWon.toLocaleString('ko-KR')}원`,
        date: today,
        time: line.time,
      }),
    ),
  }));

  await routeCategorySuggestions(page, lines);
}

/** Stubs Jev category suggestions: each merchant the app sends gets its listed category, others 기타. */
async function routeCategorySuggestions(
  page: Page,
  known: ReadonlyArray<{ merchant: string; category: Category }>,
): Promise<void> {
  await page.route('**/api/categories/suggest', async route => {
    const { merchants } = suggestionRequestSchema.parse(route.request().postDataJSON());

    await route.fulfill({
      json: {
        model: 'jev-1.14.0',
        categories: merchants.map(merchant => ({
          category: known.find(row => row.merchant === merchant)?.category ?? '기타',
          confidence: 0.95,
        })),
      },
    });
  });
}

async function importText(page: Page, text: string, expectedDrafts: number): Promise<void> {
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByLabel('카드 사용 원문', { exact: true }).fill(text);
  await page.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();
  await expect(page.locator('.draft')).toHaveCount(expectedDrafts);
  await expect(page.getByRole('status').filter({ hasText: 'Jev 분류 제안 중' })).toHaveCount(0);
  await page
    .getByRole('button', { name: `확인한 내역 ${expectedDrafts}건 등록`, exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test('a Jev text import counts as pending everywhere, a repeat import adds nothing, and review moves exact amounts for both members', async ({
  page,
  browser,
}) => {
  test.setTimeout(multiContextTimeoutMs);
  const owner = await registerSyntheticAccount(page.request, '가져오기 작성자');
  const partnerContext = await newProjectContext(browser);

  try {
    const partner = await registerSyntheticAccount(partnerContext.request, '가져오기 가족');
    const group = owner.personalGroupId;
    await joinLedger(
      { request: page.request, account: owner },
      { request: partnerContext.request, account: partner },
      group,
    );
    await routeJev(page, cardLines);
    await openLedger(page, group);
    await importText(page, cardText(cardLines), cardLines.length);

    // Jev's categories are suggestions: they fill the bars at once but every row waits in review.
    let rows: LedgerRow[] = cardLines.map(line =>
      importedRow(owner.name, {
        merchant: line.merchant,
        amountWon: line.amountWon,
        category: line.category,
      }),
    );
    await expectLedgerViews(page, { state: { rows }, viewer: owner.name });

    // The same statement again is recognised by its source and adds no row anywhere.
    await importText(page, cardText(cardLines), cardLines.length);
    await expect(page.getByRole('status')).toContainText(
      `중복 ${cardLines.length}건은 기존 기록에 연결했어요`,
    );
    await expectLedgerViews(page, { state: { rows }, viewer: owner.name });

    const partnerPage = await partnerContext.newPage();
    await openLedger(partnerPage, group);
    await expectLedgerViews(partnerPage, { state: { rows }, viewer: partner.name });

    await confirmReview(page, '합성택시');
    await confirmReview(page, '합성베이커리', '카페');
    rows = rows.map(row => {
      switch (row.merchant) {
        case '합성택시':
          return { ...row, status: 'confirmed' };
        case '합성베이커리':
          return { ...row, status: 'confirmed', category: '카페' };
        default:
          return row;
      }
    });
    await expectLedgerViews(page, { state: { rows }, viewer: owner.name });

    await openAppPage(page, 'review');
    await page.getByRole('button', { name: '제안대로 모두 확인', exact: true }).click();
    await expect(page.getByRole('heading', { name: '모두 확인했어요', exact: true })).toBeVisible();
    rows = rows.map(row => ({ ...row, status: 'confirmed' }));
    await expectLedgerViews(page, { state: { rows }, viewer: owner.name });

    await partnerPage.reload();
    await expectLedgerViews(partnerPage, { state: { rows }, viewer: partner.name });
  } finally {
    await partnerContext.close();
  }
});

const tableHeaders = ['가맹점', '이용일', '이용금액'];

const tableRows: ReadonlyArray<{ merchant: string; amountWon: number; category: Category }> = [
  { merchant: '표 마트', amountWon: 23000, category: '장보기' },
  { merchant: '표 약국', amountWon: 8700, category: '의료' },
];

type TableFile = { name: string; mimeType: string; buffer: Buffer };

function tableFile(format: 'csv' | 'xlsx'): TableFile {
  const cells = [
    tableHeaders,
    ...tableRows.map(row => [row.merchant, today, String(row.amountWon)]),
  ];

  switch (format) {
    case 'csv':
      return {
        name: 'synthetic-statement.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(cells.map(line => line.join(',')).join('\n')),
      };
    case 'xlsx': {
      const book = utils.book_new();
      utils.book_append_sheet(book, utils.aoa_to_sheet(cells), '명세서');
      return {
        name: 'synthetic-statement.xlsx',
        mimeType: 'application/octet-stream',
        buffer: write(book, { type: 'buffer', bookType: 'xlsx' }),
      };
    }
    default: {
      const unknownFormat: never = format;
      throw new Error(`Unhandled table format ${String(unknownFormat)}`);
    }
  }
}

for (const { format, categoryAgreement } of [
  { format: 'csv', categoryAgreement: 'agreed-at-sign-up' },
  { format: 'xlsx', categoryAgreement: 'never-agreed' },
] as const) {
  const useJevCategories = categoryAgreement === 'agreed-at-sign-up';
  test(`a ${format} statement import ${useJevCategories ? 'with' : 'without'} Jev categories lands in every view once`, async ({
    page,
  }) => {
    const owner = await registerSyntheticAccount(
      page.request,
      `${format} 작성자`,
      categoryAgreement,
    );
    const group = owner.personalGroupId;

    await page.route('**/api/extraction/columns', async route => {
      expect(route.request().postDataJSON()).toEqual({ headers: tableHeaders });
      await route.fulfill({
        json: {
          model: 'jev-1.14.0',
          mapping: { merchantColumn: 1, dateColumn: 2, amountColumn: 3 },
        },
      });
    });

    await routeCategorySuggestions(page, tableRows);
    let suggestionRequests = 0;
    page.on('request', request => {
      if (request.url().endsWith('/api/categories/suggest')) suggestionRequests++;
    });

    await openLedger(page, group);
    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
    await page.locator('input[type=file]').setInputFiles(tableFile(format));
    // A workbook opens the table review by itself; a CSV is plain text until the user asks for the table.
    if (format === 'csv')
      await page.getByRole('button', { name: '표 구조 확인', exact: true }).click();
    await expect(page.getByRole('heading', { name: '표를 한 번 확인하고 가져오기' })).toBeVisible();

    await page.getByRole('button', { name: 'Jev로 열 제안', exact: true }).click();
    await expect(page.getByRole('combobox', { name: '이용금액 열', exact: true })).toHaveValue('3');
    await page.getByLabel('이 표의 카드사', { exact: true }).fill('시험카드');
    await page
      .getByRole('combobox', { name: '선택한 행의 거래 종류', exact: true })
      .selectOption('purchase');
    await page
      .getByRole('button', { name: '날짜·금액을 읽을 수 있는 행 선택', exact: true })
      .click();
    await page
      .getByLabel('선택·제외한 행, 이용금액, 날짜, 원화 및 거래 종류·할부개월을 확인했습니다.', {
        exact: true,
      })
      .check();
    await page.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }).click();
    await expect(page.locator('.draft')).toHaveCount(tableRows.length);
    await expect(page.getByRole('status').filter({ hasText: '분류 제안' })).toHaveCount(0);
    await page
      .getByRole('button', { name: `확인한 내역 ${tableRows.length}건 등록`, exact: true })
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const rows = tableRows.map(row =>
      importedRow(owner.name, {
        merchant: row.merchant,
        amountWon: row.amountWon,
        category: useJevCategories ? row.category : '기타',
      }),
    );
    expect(suggestionRequests > 0).toBe(useJevCategories);
    await expectLedgerViews(page, { state: { rows }, viewer: owner.name });
    await page.reload();
    await expectLedgerViews(page, { state: { rows }, viewer: owner.name });
  });
}

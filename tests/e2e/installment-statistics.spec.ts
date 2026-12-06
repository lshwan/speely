import { test, expect } from '@playwright/test';
import {
  openLedger,
  registerSyntheticAccount,
  reloadLedger,
  seedTransactions,
} from './helpers/ledger-accounts';
import { seoulToday } from './helpers/ledger-views';

/** The first day of the Seoul month `monthsBack` months before today's. */
function firstOfSeoulMonth(monthsBack: number): string {
  const [year, month] = seoulToday().split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 - monthsBack, 1)).toISOString().slice(0, 10);
}

test('an installment purchase counts this month only its share, lowered by a linked refund', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '할부시험');
  const [purchase] = await seedTransactions(page.request, {
    writer: account,
    groupId: account.personalGroupId,
    rows: [
      {
        merchant: '할부 가구점',
        amount: 100_000,
        installments: 3,
        category: '쇼핑',
        date: firstOfSeoulMonth(2),
      },
    ],
  });
  await seedTransactions(page.request, {
    writer: account,
    groupId: account.personalGroupId,
    rows: [
      {
        merchant: '할부 가구점',
        amount: 40_000,
        kind: 'refund',
        refundOf: purchase.id,
        date: firstOfSeoulMonth(1),
      },
    ],
  });

  await openLedger(page, account.personalGroupId);

  await expect(page.locator('.big-money')).toHaveText('20,000원');
  const receiptRow = page.locator('.receipt-row');
  await expect(receiptRow).toHaveCount(1);
  await expect(receiptRow).toContainText('할부 3/3');
  await expect(receiptRow).toContainText('20,000원');
  await expect(page.locator('.receipt-total')).toContainText('20,000원');
});

test('a cancellation typed by hand links its installment purchase, so every month nets to zero', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '할부취소');
  await seedTransactions(page.request, {
    writer: account,
    groupId: account.personalGroupId,
    rows: [
      {
        merchant: '할부 가전점',
        amount: 300_000,
        installments: 3,
        category: '쇼핑',
        date: '2026-10-15',
      },
    ],
  });
  await page.clock.setFixedTime(new Date('2026-11-20T12:00:00+09:00'));
  await openLedger(page, account.personalGroupId);
  await expect(page.locator('.big-money')).toHaveText('100,000원');

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill('할부 가전점');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('시험카드');
  await page.getByLabel('금액', { exact: true }).fill('300000');
  await page.getByRole('combobox', { name: '거래 종류', exact: true }).selectOption('refund');
  await expect(
    page.getByRole('combobox', { name: '원 결제 연결', exact: true }).locator('option:checked'),
  ).toHaveText('2026-10-15 · 할부 가전점 · 시험카드 · 남은 300,000원');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  for (const day of ['2026-10-20', '2026-11-20', '2026-12-20']) {
    await page.clock.setFixedTime(new Date(`${day}T12:00:00+09:00`));
    await reloadLedger(page);
    await expect(page.locator('.big-money'), day).toHaveText('0원');
  }
});

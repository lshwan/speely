import { test, expect } from '@playwright/test';
import { openLedger, registerSyntheticAccount, seedTransactions } from './helpers/ledger-accounts';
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

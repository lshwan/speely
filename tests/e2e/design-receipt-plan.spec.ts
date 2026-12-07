import { test, expect, type Page } from '@playwright/test';
import { routeDesignGuard, stubDesignModel } from './helpers/design-model';
import {
  reloadLedger,
  registerSyntheticAccount,
  seedTransactions,
  waitForLedger,
} from './helpers/ledger-accounts';

/** The new ledger's paper template lists its receipt fifth. */
const receiptIndex = 4;

const rowLimitPlan = {
  actions: [
    { op: 'setWidgetRowLimit', index: receiptIndex, value: 2, widget: null },
    { op: 'setWidgetTotalScope', index: receiptIndex, value: 'listed', widget: null },
  ],
};

function receipt(page: Page) {
  return page.locator('.widget-receipt');
}

test('a design request sets how many rows a receipt lists and that its total sums only those rows', async ({
  page,
}) => {
  await stubDesignModel(page, [rowLimitPlan]);
  await routeDesignGuard(page, () => ({ status: 200 }));
  const account = await registerSyntheticAccount(page.request, '영수증설계시험');
  for (const amount of [1000, 2000, 4000])
    await seedTransactions(page.request, {
      writer: account,
      groupId: account.personalGroupId,
      rows: [{ merchant: `가게 ${amount}`, amount }],
    });
  await page.goto('/');
  await waitForLedger(page);

  await expect(receipt(page).locator('.receipt-row')).toHaveCount(3);
  await expect(receipt(page).locator('.receipt-total')).toContainText('기간 전체 3건 합계');
  await expect(receipt(page).locator('.receipt-total')).toContainText('7,000');

  await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
  await page
    .getByRole('textbox', { name: '원하는 다이어리 디자인', exact: true })
    .fill('영수증에 2줄만 보여주고 그 2줄 합계를 보여줘');
  await page.getByRole('button', { name: '디자인 생성', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('디자인을 만들었어요');

  await expect(receipt(page).locator('.receipt-row')).toHaveCount(2);
  await expect(receipt(page).locator('.receipt-total')).toContainText('위 2줄 합계');
  await expect(receipt(page).locator('.receipt-total')).toContainText('6,000');

  await page.getByRole('button', { name: '변경 저장', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('저장');
  await reloadLedger(page);

  await expect(receipt(page).locator('.receipt-row')).toHaveCount(2);
  await expect(receipt(page).locator('.receipt-total')).toContainText('위 2줄 합계');
});

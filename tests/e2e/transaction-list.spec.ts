import { test, expect, type Page } from '@playwright/test';
import { z } from 'zod';
import { monthOf, shiftMonth } from '../../domain/spend-days';
import { bulkConfirmUndoWindowMs } from '../../app/ledger/useBulkConfirm';
import { openLedger, registerSyntheticAccount, seedTransactions } from './helpers/ledger-accounts';
import { openAppPage, seoulToday } from './helpers/ledger-views';

const pageSizes = [
  { width: 390, height: 844 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
] as const;

const crowdedDayRows = 24;

function shownMerchants(page: Page): Promise<string[]> {
  return page.locator('.transaction-list .transaction-detail strong').allTextContents();
}

async function expectNoPageScroll(page: Page): Promise<void> {
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight),
  ).toBeLessThanOrEqual(0);
}

test('소비 내역 shows one Seoul month newest spend first under day headings, inside its own scroller', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '월별 기록자');
  const today = seoulToday();
  const lastMonth = `${shiftMonth(monthOf(today), -1)}-15`;
  await seedTransactions(page.request, {
    writer: account,
    groupId: account.personalGroupId,
    rows: [
      { merchant: '시간모름가게', amount: 3000, time: null },
      { merchant: '아침빵집', amount: 4000, time: '08:10' },
      { merchant: '저녁식당', amount: 21000, time: '20:30' },
      { merchant: '지난달서점', amount: 15000, date: lastMonth, classification: 'confirmed' },
    ],
  });
  await openLedger(page, account.personalGroupId);
  await openAppPage(page, 'transactions');

  await expect(page.locator('.month-heading h2')).toHaveText(/3건$/);
  await expect(page.locator('.transaction-day')).toHaveAttribute('data-date', today);
  expect(await shownMerchants(page)).toEqual(['저녁식당', '아침빵집', '시간모름가게']);
  await expect(page.getByRole('button', { name: '다음 달', exact: true })).toBeDisabled();

  await page.getByRole('button', { name: '이전 달', exact: true }).click();
  await expect(page.locator('.month-heading h2')).toHaveText(/1건$/);
  expect(await shownMerchants(page)).toEqual(['지난달서점']);
  await expect(page.getByRole('button', { name: '이전 달', exact: true })).toBeDisabled();

  await page.getByRole('button', { name: '다음 달', exact: true }).click();
  const people = page.getByRole('button', { name: '저녁식당 사람 정보 수정', exact: true });
  await people.click();
  const popover = page.getByRole('group', { name: '저녁식당 사람 정보', exact: true });
  await expect(popover).toContainText('나 기록');
  await expect(popover.getByRole('combobox', { name: '저녁식당 카드 소유자' })).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await expect(people).toBeFocused();
});

test('a crowded month scrolls inside the list with its month and day headings pinned, never the page', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '긴목록 기록자');
  await seedTransactions(page.request, {
    writer: account,
    groupId: account.personalGroupId,
    rows: [...Array(crowdedDayRows).keys()].map(index => ({
      merchant: `긴목록가게${index + 1}`,
      amount: 1000 + index,
    })),
  });
  await openLedger(page, account.personalGroupId);

  for (const size of pageSizes) {
    await page.setViewportSize(size);
    for (const target of ['transactions', 'review'] as const) {
      await openAppPage(page, target);
      await expect(page.locator('.transaction')).toHaveCount(crowdedDayRows);
      await expectNoPageScroll(page);

      const body = page.locator('.page-body');
      await body.evaluate(element => element.scrollTo(0, element.scrollHeight));
      expect(await body.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
      await expect(page.locator('.transaction-panel > .panel-heading')).toBeInViewport();
      await expect(page.locator('.day-heading')).toBeInViewport();
      await expectNoPageScroll(page);
    }
  }
});

test('제안대로 모두 확인 waits for 실행 취소 before saving, and leaving 분류 확인 saves it at once', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '일괄확인 기록자');
  await seedTransactions(page.request, {
    writer: account,
    groupId: account.personalGroupId,
    rows: [
      { merchant: '일괄카페', amount: 4500 },
      { merchant: '일괄식당', amount: 12000 },
    ],
  });
  const confirmRequests: string[] = [];
  page.on('request', request => {
    if (request.method() === 'PATCH' && request.url().includes('/transactions/'))
      confirmRequests.push(request.url());
  });
  await openLedger(page, account.personalGroupId);
  await openAppPage(page, 'review');
  const confirmAll = page.getByRole('button', { name: '제안대로 모두 확인', exact: true });

  await confirmAll.click();
  await expect(page.locator('.panel-heading h2')).toHaveText('확인할 내역 0건');
  await expect(page.locator('.bulk-undo')).toContainText('2건 확인');
  await page.getByRole('button', { name: '실행 취소', exact: true }).click();
  await expect(page.locator('.transaction')).toHaveCount(2);
  await expect(page.locator('.panel-heading h2')).toHaveText('확인할 내역 2건');
  expect(confirmRequests).toHaveLength(0);

  await confirmAll.click();
  await openAppPage(page, 'transactions');
  // Well inside the undo window, so only leaving the page can have saved it.
  await expect(page.getByRole('status')).toContainText('분류를 모두 확인했어요.', {
    timeout: bulkConfirmUndoWindowMs / 2,
  });
  expect(confirmRequests).toHaveLength(2);
  await expect(page.locator('.category-tag')).toHaveText(['기타', '기타']);

  const stored = z
    .array(z.object({ classification: z.string() }))
    .parse(
      await (await page.request.get(`/api/groups/${account.personalGroupId}/transactions`)).json(),
    );
  expect(stored.map(row => row.classification)).toEqual(['confirmed', 'confirmed']);
});

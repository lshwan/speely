import { test, expect, type Page } from '@playwright/test';
import { z } from 'zod';
import { monthOf, shiftMonth } from '../../domain/spend-days';
import { bulkConfirmUndoWindowMs } from '../../app/ledger/bulk-confirm-hold';
import {
  joinLedger,
  newProjectContext,
  openLedger,
  registerSyntheticAccount,
  seedTransactions,
} from './helpers/ledger-accounts';
import { openAppPage, seoulToday } from './helpers/ledger-views';

const pageSizes = [
  { width: 390, height: 844 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
] as const;

const crowdedDayRows = 24;

const livePollIntervalMs = 30_000;

/** Longer than the row's text column beside a ten-digit amount at phone width. */
const longIssuer = '시험은행 법인 체크 KB국민카드';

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

test('a row keeps its time and card on one line beside a ten-digit amount, cut short at phone width', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '큰금액 기록자');
  await seedTransactions(page.request, {
    writer: account,
    groupId: account.personalGroupId,
    rows: [{ merchant: '큰가게', amount: 1_000_000_000, time: '23:59', issuer: longIssuer }],
  });
  await openLedger(page, account.personalGroupId);
  await page.setViewportSize(pageSizes[0]);
  await openAppPage(page, 'transactions');

  const meta = page.locator('.transaction-list .transaction-meta');
  await expect(meta).toHaveText(`23:59 · ${longIssuer}`);
  const lineCount = await meta.evaluate(element => {
    const metaRange = document.createRange();
    metaRange.selectNodeContents(element);
    return new Set([...metaRange.getClientRects()].map(line => Math.round(line.top))).size;
  });
  expect(lineCount).toBe(1);
  await expect(meta).toHaveCSS('text-overflow', 'ellipsis');
  expect(await meta.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
  await expect(page.locator('.transaction-amount')).toHaveText('1,000,000,000원');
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

test('소비 내역 opens on the latest month with spending when this month has none', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '지난달 기록자');
  const lastMonth = shiftMonth(monthOf(seoulToday()), -1);
  await seedTransactions(page.request, {
    writer: account,
    groupId: account.personalGroupId,
    rows: [{ merchant: '지난달만가게', amount: 7000, date: `${lastMonth}-03` }],
  });
  await openLedger(page, account.personalGroupId);
  await openAppPage(page, 'transactions');

  expect(await shownMerchants(page)).toEqual(['지난달만가게']);
  await expect(page.getByRole('button', { name: '다음 달', exact: true })).toBeEnabled();
});

test('분류 확인 names the month in its day headings, since the inbox spans months', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '여러달 검토자');
  const today = seoulToday();
  const lastMonth = shiftMonth(monthOf(today), -1);
  await seedTransactions(page.request, {
    writer: account,
    groupId: account.personalGroupId,
    rows: [
      { merchant: '이번달검토', amount: 3000 },
      { merchant: '지난달검토', amount: 4000, date: `${lastMonth}-07` },
    ],
  });
  await openLedger(page, account.personalGroupId);
  await openAppPage(page, 'review');

  await expect(page.locator('.day-heading').last()).toContainText(
    `${Number(lastMonth.slice(5, 7))}월 7일 `,
  );
  await expect(page.locator('.day-heading').first()).toContainText(
    `${Number(today.slice(5, 7))}월 ${Number(today.slice(8, 10))}일 `,
  );
});

test('switching the ledger during the undo window saves the held confirms first', async ({
  page,
  browser,
}) => {
  const account = await registerSyntheticAccount(page.request, '가계부전환 기록자');
  const otherContext = await newProjectContext(browser);

  try {
    const owner = await registerSyntheticAccount(otherContext.request, '다른 가계부 주인');
    await joinLedger(
      { request: otherContext.request, account: owner },
      { request: page.request, account },
      owner.personalGroupId,
    );
    await seedTransactions(page.request, {
      writer: account,
      groupId: account.personalGroupId,
      rows: [{ merchant: '전환카페', amount: 4500 }],
    });
    await openLedger(page, account.personalGroupId);
    await openAppPage(page, 'review');
    await page.getByRole('button', { name: '제안대로 모두 확인', exact: true }).click();

    const ledgerSelect = page
      .getByRole('combobox', { name: /^(모바일 )?가계부 선택$/ })
      .filter({ visible: true });
    await ledgerSelect.selectOption(owner.personalGroupId);
    await expect(ledgerSelect).toHaveValue(owner.personalGroupId, {
      timeout: bulkConfirmUndoWindowMs / 2,
    });

    const stored = z
      .array(z.object({ classification: z.string() }))
      .parse(
        await (
          await page.request.get(`/api/groups/${account.personalGroupId}/transactions`)
        ).json(),
      );
    expect(stored.map(row => row.classification)).toEqual(['confirmed']);
  } finally {
    await otherContext.close();
  }
});

test('a live refresh that brings this month its first row leaves 소비 내역 on the month it opened', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '실시간 기록자');
  const lastMonth = shiftMonth(monthOf(seoulToday()), -1);
  await seedTransactions(page.request, {
    writer: account,
    groupId: account.personalGroupId,
    rows: [{ merchant: '지난달고정가게', amount: 5000, date: `${lastMonth}-03` }],
  });
  await page.clock.install();
  await openLedger(page, account.personalGroupId);
  await openAppPage(page, 'transactions');
  expect(await shownMerchants(page)).toEqual(['지난달고정가게']);

  await seedTransactions(page.request, {
    writer: account,
    groupId: account.personalGroupId,
    rows: [{ merchant: '이번달새가게', amount: 6000 }],
  });
  await page.clock.fastForward(livePollIntervalMs);
  await expect(
    page.getByRole('button', { name: /^분류 확인 ?2$/ }).filter({ visible: true }),
  ).toBeVisible();

  expect(await shownMerchants(page)).toEqual(['지난달고정가게']);
});

test('switching the ledger on 소비 내역 opens the other ledger on its own latest month', async ({
  page,
  browser,
}) => {
  const account = await registerSyntheticAccount(page.request, '월전환 기록자');
  const otherContext = await newProjectContext(browser);
  const lastMonth = shiftMonth(monthOf(seoulToday()), -1);

  try {
    const owner = await registerSyntheticAccount(otherContext.request, '지난달 가계부 주인');
    await joinLedger(
      { request: otherContext.request, account: owner },
      { request: page.request, account },
      owner.personalGroupId,
    );
    await seedTransactions(page.request, {
      writer: account,
      groupId: account.personalGroupId,
      rows: [{ merchant: '이번달내가게', amount: 4000 }],
    });
    await seedTransactions(otherContext.request, {
      writer: owner,
      groupId: owner.personalGroupId,
      rows: [{ merchant: '지난달남의가게', amount: 8000, date: `${lastMonth}-05` }],
    });
    await openLedger(page, account.personalGroupId);
    await openAppPage(page, 'transactions');
    expect(await shownMerchants(page)).toEqual(['이번달내가게']);

    await page
      .getByRole('combobox', { name: /^(모바일 )?가계부 선택$/ })
      .filter({ visible: true })
      .selectOption(owner.personalGroupId);
    await expect(page.locator('.transaction-list .transaction-detail strong')).toHaveText([
      '지난달남의가게',
    ]);
  } finally {
    await otherContext.close();
  }
});

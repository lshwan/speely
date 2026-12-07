import { test, expect, type Page } from '@playwright/test';
import {
  joinLedger,
  newProjectContext,
  openLedger,
  registerSyntheticAccount,
  seedTransactions,
} from './helpers/ledger-accounts';
import { openAppPage, seoulToday, type AppPage } from './helpers/ledger-views';

type Viewport = { width: number; height: number };

/** About what a phone keeps visible above its on-screen keyboard. */
const keyboardOpenHeightPx = 450;

/** Phone, tablet landscape and desktop: the sizes the design rules check a page at. */
const viewportsByProject: Readonly<Record<string, ReadonlyArray<Viewport>>> = Object.freeze({
  desktop: [
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
  ],
  mobile: [{ width: 390, height: 844 }],
});

function projectViewports(): ReadonlyArray<Viewport> {
  return viewportsByProject[test.info().project.name] ?? [];
}

async function expectNoPageScroll(page: Page): Promise<void> {
  const heights = await page.evaluate(() => ({
    page: document.documentElement.scrollHeight,
    viewport: innerHeight,
  }));
  expect(heights.page).toBeLessThanOrEqual(heights.viewport + 1);
}

async function screenshotPage(page: Page, name: AppPage, viewport: Viewport): Promise<void> {
  await page.screenshot({
    path: `reports/sharing-chat-layout/${name}-${viewport.width}x${viewport.height}.png`,
  });
}

/** The chat page's keyboard shrinks the visible height; sharing opened afterwards must size to its own viewport. */
async function expectFrameFollowsViewportAfterChat(page: Page): Promise<void> {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error('The page has no viewport');
  await openAppPage(page, 'chat');
  await page.setViewportSize({ width: viewport.width, height: keyboardOpenHeightPx });
  await openAppPage(page, 'share');
  await page.setViewportSize(viewport);
  await expect
    .poll(() => page.locator('.main').evaluate(main => main.getBoundingClientRect().height))
    .toBeCloseTo(viewport.height, 0);
  await expectNoPageScroll(page);
}

/** A date in the month before the given Seoul date. */
function previousMonthDate(today: string): string {
  const [year, month] = today.split('-').map(Number);
  const previous = new Date(Date.UTC(year, month - 2, 15));
  return previous.toISOString().slice(0, 10);
}

test('sharing shows each member’s spending this month and fits one screen', async ({
  page,
  browser,
}) => {
  const owner = await registerSyntheticAccount(page.request, '나눔주인');
  const partnerContext = await newProjectContext(browser);

  try {
    const partner = await registerSyntheticAccount(partnerContext.request, '나눔짝꿍');
    const group = owner.personalGroupId;
    await joinLedger(
      { request: page.request, account: owner },
      { request: partnerContext.request, account: partner },
      group,
    );
    await seedTransactions(page.request, {
      writer: owner,
      groupId: group,
      rows: [
        { merchant: '주인 장보기', amount: 12_345, consumerId: owner.userId },
        { merchant: '주인 환불', amount: 1_000, kind: 'refund', consumerId: owner.userId },
        { merchant: '짝꿍 카페', amount: 6_789, consumerId: partner.userId },
        { merchant: '모르는 소비', amount: 2_500 },
        {
          merchant: '지난달 소비',
          amount: 900_000,
          consumerId: partner.userId,
          date: previousMonthDate(seoulToday()),
        },
      ],
    });

    await openLedger(page, group);
    await openAppPage(page, 'share');
    const shares = page.getByRole('list', { name: '이번 달 소비한 사람' });

    await expect(shares.getByRole('listitem').filter({ hasText: '나눔주인' })).toContainText(
      '11,345원',
    );
    await expect(shares.getByRole('listitem').filter({ hasText: '나눔짝꿍' })).toContainText(
      '6,789원',
    );
    await expect(shares.getByRole('listitem').filter({ hasText: '미확인' })).toContainText(
      '2,500원',
    );
    await expect(page.locator('.member-spending-total')).toContainText('20,634원');

    await expect(page.locator('main .primary').filter({ visible: true })).toHaveCount(1);
    await expect(page.locator('main .eyebrow')).toHaveCount(0);

    for (const viewport of projectViewports()) {
      await page.setViewportSize(viewport);
      await screenshotPage(page, 'share', viewport);
      await expectNoPageScroll(page);
    }

    await expectFrameFollowsViewportAfterChat(page);

    await page.getByRole('button', { name: '초대 코드로 참여', exact: true }).click();
    await expect(page.getByRole('button', { name: '함께 쓰기 시작', exact: true })).toBeVisible();
    await expectNoPageScroll(page);
  } finally {
    await partnerContext.close();
  }
});

test('chat offers suggestion chips, a one-line disclosure, and keeps its history inside one screen', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '이야기시험');
  await page.route('**/api/groups/*/chat', route =>
    route.fulfill({ json: { text: '이번 달 카페에 12,000원을 썼어요.' } }),
  );
  await openLedger(page, account.personalGroupId);
  await openAppPage(page, 'chat');

  await expect(page.locator('main .eyebrow')).toHaveCount(0);
  for (const viewport of projectViewports()) {
    await page.setViewportSize(viewport);
    await page.screenshot({
      path: `reports/sharing-chat-layout/chat-empty-${viewport.width}x${viewport.height}.png`,
    });
    await expectNoPageScroll(page);
  }
  const disclosure = page.locator('.chat-panel .disclosure');
  await expect(disclosure.locator('summary')).toHaveText('질문만 보내요');
  await expect(disclosure.locator('.disclosure-detail')).toBeHidden();

  const sent = page.waitForRequest(request => request.url().endsWith('/chat'));
  await page.getByRole('button', { name: '이번 달 카페에 얼마나 썼어?', exact: true }).click();
  expect((await sent).postDataJSON()).toEqual({ prompt: '이번 달 카페에 얼마나 썼어?' });
  await expect(page.locator('.message.assistant')).toHaveCount(1);

  for (let i = 0; i < 8; i++) {
    await page.getByRole('textbox', { name: '소비 질문', exact: true }).fill(`질문 ${i}`);
    await page.getByRole('button', { name: '질문 보내기', exact: true }).click();
    await expect(page.locator('.message.assistant')).toHaveCount(i + 2);
  }

  for (const viewport of projectViewports()) {
    await page.setViewportSize(viewport);
    await screenshotPage(page, 'chat', viewport);
    await expectNoPageScroll(page);
    await expect(page.getByRole('textbox', { name: '소비 질문', exact: true })).toBeInViewport();
    const history = await page
      .locator('.messages')
      .evaluate(messages => ({ scroll: messages.scrollHeight, height: messages.clientHeight }));
    expect(history.scroll).toBeGreaterThan(history.height);
    await expect(page.locator('.message.assistant').last()).toBeInViewport();
  }
});

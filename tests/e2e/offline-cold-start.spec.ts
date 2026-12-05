import { test, expect, type Page } from '@playwright/test';
import { registerSyntheticAccount, type SyntheticAccount } from './helpers/ledger-accounts';
import { openSettings } from './helpers/ledger-actions';

const apiRequests = '**/api/**';

type ApiTraffic = { sessionChecks: number; transactionPosts: number };

function countApiTraffic(page: Page, account: SyntheticAccount): ApiTraffic {
  const traffic = { sessionChecks: 0, transactionPosts: 0 };
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path === '/api/me') traffic.sessionChecks++;
    if (
      request.method() === 'POST' &&
      path === `/api/groups/${account.personalGroupId}/transactions`
    )
      traffic.transactionPosts++;
  });
  return traffic;
}

async function rememberedSessionOwner(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const lastSession = await import('/app/offline/last-session.ts' as string);
    const stored = await lastSession.loadLastSession(Date.now());
    return stored?.ownerId ?? null;
  });
}

/** Closes the app with the server unreachable and starts it again, as a cold start without network. */
async function startOffline(page: Page): Promise<void> {
  await page.route(apiRequests, route => route.abort('internetdisconnected'));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('로그인 상태를 확인할 수 없어요');
}

async function recordOffline(page: Page, merchant: string, amountWon: number): Promise<void> {
  await page.getByRole('button', { name: '오프라인으로 소비 기록', exact: true }).click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill(merchant);
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill(String(amountWon));
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  const held = page.getByRole('region', { name: '보관된 등록 요청' });
  await expect(held).toContainText(merchant);
  await expect(held.getByRole('status')).toContainText('로그인이 확인되면');
  await expect(
    page.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }),
  ).toHaveCount(0);
}

/** The network returns while the app is open, or the app was closed and starts again with network. */
const reconnections = ['while-open', 'after-restart'] as const;

type Reconnection = (typeof reconnections)[number];

async function reconnect(page: Page, reconnection: Reconnection): Promise<void> {
  await page.unroute(apiRequests);
  if (reconnection === 'after-restart') {
    await page.reload();
    return;
  }

  // Repeated network events must not check the session, or send, more than once.
  await page.evaluate(() => {
    for (let i = 0; i < 3; i++) window.dispatchEvent(new Event('online'));
  });
}

async function storedTransactionCount(page: Page, account: SyntheticAccount): Promise<number> {
  const response = await page.request.get(`/api/groups/${account.personalGroupId}/transactions`);
  const rows: unknown[] = await response.json();
  return rows.length;
}

for (const reconnection of reconnections)
  test(`a cold start without network records into the last ledger and sends once after the session check (${reconnection})`, async ({
    page,
  }) => {
    const account = await registerSyntheticAccount(page.request, '오프라인 시작');
    await page.goto('/');
    await expect(page.locator('.big-money')).toHaveText('0원');
    await expect.poll(() => rememberedSessionOwner(page)).toBe(account.userId);
    const traffic = countApiTraffic(page, account);

    await startOffline(page);
    await recordOffline(page, 'COLD START CAFE', 7300);
    expect(traffic.transactionPosts).toBe(0);

    const checksBeforeReconnect = traffic.sessionChecks;
    await reconnect(page, reconnection);

    await expect(page.locator('.big-money')).toContainText('7,300');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(traffic.sessionChecks - checksBeforeReconnect).toBe(1);
    expect(traffic.transactionPosts).toBe(1);
    expect(await storedTransactionCount(page, account)).toBe(1);

    await page.reload();
    await expect(page.locator('.big-money')).toContainText('7,300');
    await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
    await expect(page.getByRole('region', { name: '보관된 등록 요청' })).toHaveCount(0);
    expect(traffic.transactionPosts).toBe(1);
  });

for (const reconnection of reconnections)
  for (const ending of ['signed-out', 'another-account'] as const)
    test(`a session that is not the recording one keeps the offline record on the device and says so (${ending}, ${reconnection})`, async ({
      page,
    }) => {
      const account = await registerSyntheticAccount(page.request, '오프라인 보관');
      await page.goto('/');
      await expect(page.locator('.big-money')).toHaveText('0원');
      await expect.poll(() => rememberedSessionOwner(page)).toBe(account.userId);
      const traffic = countApiTraffic(page, account);

      await startOffline(page);
      await recordOffline(page, 'HELD OFFLINE CAFE', 4200);

      if (ending === 'signed-out')
        expect(
          (
            await page.request.post('/api/auth/logout', {
              headers: { origin: new URL(page.url()).origin, 'x-csrf-token': account.csrf },
            })
          ).status(),
        ).toBe(200);
      else await registerSyntheticAccount(page.request, '다른 계정');

      await reconnect(page, reconnection);

      const held = page.getByRole('status').filter({ hasText: '이 기기에 보관했어요' });
      await expect(held).toBeVisible();
      expect(traffic.transactionPosts).toBe(0);

      if (ending === 'another-account') return;

      await page.getByLabel('이메일', { exact: true }).fill(account.email);
      await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
      await page.getByRole('button', { name: '로그인', exact: true }).click();
      await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
      await expect(page.getByRole('region', { name: '보관된 등록 요청' })).toContainText(
        'HELD OFFLINE CAFE',
      );
      expect(traffic.transactionPosts).toBe(0);
      expect(await storedTransactionCount(page, account)).toBe(0);
    });

test('signing out removes the offline start', async ({ page }) => {
  await registerSyntheticAccount(page.request, '로그아웃 시작');
  await page.goto('/');
  await expect(page.locator('.big-money')).toHaveText('0원');
  await expect.poll(() => rememberedSessionOwner(page)).not.toBeNull();

  await openSettings(page);
  await page.getByRole('button', { name: '이 계정에서 로그아웃', exact: true }).click();
  await expect(page.getByLabel('이메일', { exact: true })).toBeVisible();
  expect(await rememberedSessionOwner(page)).toBeNull();

  await startOffline(page);
  await expect(page.getByRole('button', { name: '연결 다시 시도', exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: '오프라인으로 소비 기록', exact: true }),
  ).toHaveCount(0);
});

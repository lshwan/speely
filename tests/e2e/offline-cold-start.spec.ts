import { test, expect, type Page } from '@playwright/test';
import { registerSyntheticAccount, type SyntheticAccount } from './helpers/ledger-accounts';
import { openSettings } from './helpers/ledger-actions';
import { rememberedSessionOwner } from './helpers/remembered-session';
import { sessionRecheckDelaysMs } from '../../app/account/session-recheck';

const apiRequests = '**/api/**';

type ApiTraffic = { sessionChecks: number; transactionPosts: number };

/** Counts the app's requests in every page of its browser context, so a restarted app is counted too. */
function countApiTraffic(page: Page, account: SyntheticAccount): ApiTraffic {
  const traffic = { sessionChecks: 0, transactionPosts: 0 };
  const context = page.context();
  // Only checks that reached the server count: automatic checks keep failing while it is unreachable.
  context.on('response', response => {
    if (new URL(response.url()).pathname === '/api/me') traffic.sessionChecks++;
  });
  context.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (
      request.method() === 'POST' &&
      path === `/api/groups/${account.personalGroupId}/transactions`
    )
      traffic.transactionPosts++;
  });
  return traffic;
}

async function rememberedConfirmationMs(page: Page): Promise<number | null> {
  return page.evaluate(async () => {
    const lastSession = await import('/app/offline/last-session.ts' as string);
    const stored = await lastSession.readLastSession();
    return stored?.confirmedAt ?? null;
  });
}

/** Closes the app with the server unreachable and starts it again, as a cold start without network. */
async function startOffline(page: Page): Promise<void> {
  await page.route(apiRequests, route => route.abort('internetdisconnected'));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('로그인 상태를 확인할 수 없어요');
}

async function recordOffline(page: Page, merchant: string, amountWon: number): Promise<void> {
  const recordMore = page.getByRole('button', { name: '소비 더 기록하기', exact: true });
  if (await recordMore.isVisible()) await recordMore.click();
  else await page.getByRole('button', { name: '오프라인으로 소비 기록', exact: true }).click();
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

/** Closes the app and returns a blank page in the same browser context to start it again in. */
async function closeApp(page: Page): Promise<Page> {
  // Closed, not reloaded: a reloading document's automatic checks can still reach the server.
  const restarted = await page.context().newPage();
  await page.close();
  return restarted;
}

/** Brings the network back and returns the page the app then runs in. */
async function reconnect(page: Page, reconnection: Reconnection): Promise<Page> {
  if (reconnection === 'after-restart') {
    const restarted = await closeApp(page);
    await restarted.goto('/');
    return restarted;
  }

  await page.unroute(apiRequests);
  // Repeated network events must not check the session, or send, more than once.
  await page.evaluate(() => {
    for (let i = 0; i < 3; i++) window.dispatchEvent(new Event('online'));
  });
  return page;
}

async function storedTransactionCount(page: Page, account: SyntheticAccount): Promise<number> {
  const response = await page.request.get(`/api/groups/${account.personalGroupId}/transactions`);
  const rows: unknown[] = await response.json();
  return rows.length;
}

/** Holds the offline-start store busy so a sign-out's erase waits until `releaseOfflineStartStore`. */
async function holdOfflineStartStore(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open('speely-offline-start');
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const database = opening.result;
          const transaction = database.transaction('sessions', 'readwrite');
          const sessions = transaction.objectStore('sessions');
          document.documentElement.dataset.offlineStartHeld = 'true';
          const keepBusy = () => {
            if (document.documentElement.dataset.offlineStartHeld !== 'true') return;
            sessions.get('held-by-test').onsuccess = keepBusy;
          };
          keepBusy();
          transaction.oncomplete = () => database.close();
          resolve();
        };
      }),
  );
}

async function releaseOfflineStartStore(page: Page): Promise<void> {
  await page.evaluate(() => {
    delete document.documentElement.dataset.offlineStartHeld;
  });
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
    await recordOffline(page, 'COLD START BAKERY', 4000);
    await expect(page.getByRole('region', { name: '보관된 등록 요청' })).toContainText(
      'COLD START CAFE',
    );
    expect(traffic.transactionPosts).toBe(0);

    const checksBeforeReconnect = traffic.sessionChecks;
    const app = await reconnect(page, reconnection);

    await expect(app.locator('.big-money')).toContainText('11,300');
    await expect(app.getByRole('dialog')).toHaveCount(0);
    expect(traffic.sessionChecks - checksBeforeReconnect).toBe(1);
    expect(traffic.transactionPosts).toBe(1);
    expect(await storedTransactionCount(app, account)).toBe(2);

    await app.reload();
    await expect(app.locator('.big-money')).toContainText('11,300');
    await app.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
    await expect(app.getByRole('region', { name: '보관된 등록 요청' })).toHaveCount(0);
    expect(traffic.transactionPosts).toBe(1);
  });

// The page's clock runs on while the pause is requested; pausing a moment ahead never lands in its past.
const pauseMarginMs = 250;

test('a held record is sent with no tap when the first session check after reconnecting fails', async ({
  page,
}) => {
  await page.clock.install();
  const account = await registerSyntheticAccount(page.request, '재확인 전송');
  await page.goto('/');
  await expect(page.locator('.big-money')).toHaveText('0원');
  await expect.poll(() => rememberedSessionOwner(page)).toBe(account.userId);
  const traffic = countApiTraffic(page, account);

  await startOffline(page);
  await recordOffline(page, 'RETRIED CAFE', 6100);
  await page.clock.pauseAt(await page.evaluate(marginMs => Date.now() + marginMs, pauseMarginMs));

  let firstCheckFails = true;
  await page.route('**/api/me', route => {
    if (!firstCheckFails) return route.continue();
    firstCheckFails = false;
    return route.abort('internetdisconnected');
  });
  await page.unroute(apiRequests);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  // A check still in flight at the reconnect is followed by one a moment later on the paused clock.
  await expect(async () => {
    await page.clock.fastForward(Math.min(...sessionRecheckDelaysMs));
    expect(firstCheckFails).toBe(false);
  }).toPass();

  // Small steps: a jump past the request timeout would abort the requests it just started.
  await expect(async () => {
    await page.clock.fastForward(Math.min(...sessionRecheckDelaysMs));
    await expect(page.locator('.big-money')).toContainText('6,100', { timeout: 1000 });
  }).toPass();
  expect(traffic.transactionPosts).toBe(1);
  expect(await storedTransactionCount(page, account)).toBe(1);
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

      const app = await reconnect(page, reconnection);

      const held = app.getByRole('status').filter({ hasText: '이 기기에 보관했어요' });
      await expect(held).toBeVisible();
      expect(traffic.transactionPosts).toBe(0);

      if (ending === 'another-account') return;

      await app.getByLabel('이메일', { exact: true }).fill(account.email);
      await app.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
      await app.getByRole('button', { name: '로그인', exact: true }).click();
      await app.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
      await expect(app.getByRole('region', { name: '보관된 등록 요청' })).toContainText(
        'HELD OFFLINE CAFE',
      );
      expect(traffic.transactionPosts).toBe(0);
      expect(await storedTransactionCount(app, account)).toBe(0);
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

const dayMs = 86400_000;

const livePollIntervalMs = 30_000;

// These only bound how surely the test catches a regression; with the guard in place it passes at any speed.
const pollSettleMs = 1000;

const rewriteSettleMs = 500;

test('a live refresh answered while signing out does not bring the offline start back', async ({
  page,
}) => {
  await page.clock.install();
  const account = await registerSyntheticAccount(page.request, '로그아웃 중 새로고침');
  await page.goto('/');
  await expect(page.locator('.big-money')).toHaveText('0원');
  await expect.poll(() => rememberedSessionOwner(page)).toBe(account.userId);
  await openSettings(page);

  let releasePoll = () => {};
  const pollReleased = new Promise<void>(resolve => {
    releasePoll = resolve;
  });
  let notePollHeld = () => {};
  const pollHeld = new Promise<void>(resolve => {
    notePollHeld = resolve;
  });
  await page.route(`**/api/groups/${account.personalGroupId}/transactions`, async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    notePollHeld();
    await pollReleased;
    await route.fulfill({ response });
  });
  const pollAnswered = page.waitForResponse(
    response =>
      response.request().method() === 'GET' &&
      new URL(response.url()).pathname === `/api/groups/${account.personalGroupId}/transactions`,
  );
  await page.clock.fastForward(livePollIntervalMs);
  await pollHeld;

  await holdOfflineStartStore(page);
  const signedOut = page.waitForResponse('**/api/auth/logout');
  await page.getByRole('button', { name: '이 계정에서 로그아웃', exact: true }).click();
  await signedOut;
  releasePoll();
  await pollAnswered;
  await page.waitForTimeout(pollSettleMs);
  await releaseOfflineStartStore(page);

  await expect(page.getByLabel('이메일', { exact: true })).toBeVisible();
  await page.waitForTimeout(rewriteSettleMs);
  expect(await rememberedSessionOwner(page)).toBeNull();
});

for (const restartedWith of ['network', 'no-network'] as const)
  test(`ids that expire after an offline start still settle its record at that start (restarted with ${restartedWith})`, async ({
    page,
  }) => {
    const nowMs = Date.now();
    await page.clock.setFixedTime(nowMs - 8 * dayMs);
    const account = await registerSyntheticAccount(page.request, '만료 시작');
    await page.goto('/');
    await expect(page.locator('.big-money')).toHaveText('0원');
    await expect.poll(() => rememberedSessionOwner(page)).toBe(account.userId);
    const traffic = countApiTraffic(page, account);

    await page.clock.setFixedTime(nowMs - 2 * dayMs);
    await startOffline(page);
    await recordOffline(page, 'EXPIRING CAFE', 5100);

    // The app is closed before the days pass, so only the restart sees the expired ids.
    const app = await closeApp(page);
    if (restartedWith === 'no-network')
      await app.route(apiRequests, route => route.abort('internetdisconnected'));
    await app.clock.setFixedTime(nowMs);
    await app.goto('/');

    if (restartedWith === 'no-network') {
      await expect(app.getByRole('alert')).toContainText('로그인 상태를 확인할 수 없어요');
      await expect(
        app.getByRole('status').filter({ hasText: '이 기기에 보관했어요' }),
      ).toBeVisible();
      await expect(
        app.getByRole('button', { name: '오프라인으로 소비 기록', exact: true }),
      ).toHaveCount(0);
      expect(await rememberedSessionOwner(app)).toBeNull();
      expect(traffic.transactionPosts).toBe(0);
      return;
    }

    await expect(app.locator('.big-money')).toContainText('5,100');
    expect(traffic.transactionPosts).toBe(1);
    expect(await storedTransactionCount(app, account)).toBe(1);
  });

test('an offline record kept as a draft first is held once, and its draft is not offered again', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '초안 보관');
  await page.goto('/');
  await expect(page.locator('.big-money')).toHaveText('0원');
  await expect.poll(() => rememberedSessionOwner(page)).toBe(account.userId);

  await startOffline(page);
  await page.getByRole('button', { name: '오프라인으로 소비 기록', exact: true }).click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill('DRAFTED OFFLINE CAFE');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill('6200');
  await page.getByRole('button', { name: '작성 중인 기록 보관', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('초안을 보관했어요');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('region', { name: '보관된 등록 요청' })).toContainText(
    'DRAFTED OFFLINE CAFE',
  );

  await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
  await page.getByRole('button', { name: '오프라인으로 소비 기록', exact: true }).click();
  await page.getByRole('button', { name: '소비 더 기록하기', exact: true }).click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await expect(page.getByLabel('어디에서', { exact: true })).toHaveValue('');
  await expect(
    page.getByRole('button', { name: '보관한 초안 이어 쓰기', exact: true }),
  ).toHaveCount(0);
});

test('a long-running app keeps its offline start fresh from the live refresh, not only from restarts', async ({
  page,
}) => {
  const nowMs = Date.now();
  await page.clock.install({ time: nowMs - 8 * dayMs });
  const account = await registerSyntheticAccount(page.request, '오래 켜둔 앱');
  await page.goto('/');
  await expect(page.locator('.big-money')).toHaveText('0원');
  await expect
    .poll(async () => (await rememberedConfirmationMs(page)) ?? nowMs)
    .toBeLessThan(nowMs - 7 * dayMs);

  await page.clock.setSystemTime(nowMs);
  await page.clock.fastForward(livePollIntervalMs);
  await expect.poll(() => rememberedConfirmationMs(page)).toBeGreaterThanOrEqual(nowMs);
  expect(await rememberedSessionOwner(page)).toBe(account.userId);
});

test('a held offline request that is full says so in Korean and keeps what it holds', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '가득 찬 보관');
  await page.goto('/');
  await expect(page.locator('.big-money')).toHaveText('0원');
  await expect.poll(() => rememberedSessionOwner(page)).toBe(account.userId);
  await page.evaluate(
    async ({ ownerId, groupId }) => {
      const outbox = await import('/app/offline/import-outbox.ts' as string);
      const transactions = Array.from({ length: 100 }, (_, index) => ({
        clientId: crypto.randomUUID(),
        merchant: `HELD ROW ${index}`,
        issuer: '삼성',
        amount: 1000,
        currency: 'KRW',
        date: '2026-12-01',
        time: null,
        kind: 'purchase',
        installments: 1,
        category: '카페',
        classification: 'confirmed',
        source: 'manual',
        sourceKey: null,
        refundOf: null,
      }));
      await outbox.savePendingImport({
        id: crypto.randomUUID(),
        ownerId,
        groupId,
        revision: 0,
        createdAt: Date.now(),
        payload: { transactions, resolutions: [], captureId: null },
      });
    },
    { ownerId: account.userId, groupId: account.personalGroupId },
  );

  await startOffline(page);
  await page.getByRole('button', { name: '오프라인으로 소비 기록', exact: true }).click();
  await page.getByRole('button', { name: '소비 더 기록하기', exact: true }).click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill('ONE TOO MANY');
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill('3000');
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    '100건까지 보관할 수 있어요',
  );

  await page.getByRole('button', { name: '가져오기 닫기', exact: true }).click();
  await page.getByRole('button', { name: '오프라인으로 소비 기록', exact: true }).click();
  const held = page.getByRole('region', { name: '보관된 등록 요청' });
  await expect(held).toContainText('HELD ROW 99');
  await expect(held).not.toContainText('ONE TOO MANY');
});

const sheetViewports = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

test('the held request sheet on an offline start keeps the import sheet type and fits the screen', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '오프라인 시트');
  await page.goto('/');
  await expect(page.locator('.big-money')).toHaveText('0원');
  await expect.poll(() => rememberedSessionOwner(page)).toBe(account.userId);

  await startOffline(page);
  await recordOffline(page, 'SHEET CAFE', 5000);
  const held = page.getByRole('region', { name: '보관된 등록 요청' });
  await expect(held).not.toContainText('요청 ID');

  for (const viewport of sheetViewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const typeMatchesBody = await held.getByRole('status').evaluate(status => {
      const statusStyle = getComputedStyle(status);
      const bodyStyle = getComputedStyle(document.body);
      return (
        statusStyle.fontSize === bodyStyle.fontSize &&
        statusStyle.fontWeight === bodyStyle.fontWeight
      );
    });
    expect(typeMatchesBody, viewport.name).toBe(true);
    const sheetOverflows = await page
      .getByRole('dialog')
      .evaluate(sheet => sheet.scrollHeight > sheet.clientHeight);
    expect(sheetOverflows, viewport.name).toBe(false);
    for (const name of ['소비 더 기록하기', '기기의 보관 요청 삭제'])
      await expect(held.getByRole('button', { name, exact: true }), viewport.name).toBeInViewport({
        ratio: 1,
      });
  }
});

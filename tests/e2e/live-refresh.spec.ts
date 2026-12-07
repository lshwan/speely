import { test, expect, type Page, type Request, type Route } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { e2eOrigin } from './helpers/e2e-servers';
import { recordUnavailableLedgerScreens } from './helpers/ledger-accounts';

const pollIntervalMs = 30_000;

const pastVisibleAgainQuietMs = 3_000;

async function record(page: Page, merchant: string, amount: string) {
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
  await page.getByLabel('어디에서', { exact: true }).fill(merchant);
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('삼성');
  await page.getByLabel('금액', { exact: true }).fill(amount);
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

const isTransactionsRead = (request: Request) =>
  request.method() === 'GET' && /\/api\/groups\/[^/]+\/transactions$/.test(request.url());

/** Headless tabs never hide; report the state the way a backgrounded tab or app would. */
async function showAs(page: Page, state: 'visible' | 'hidden') {
  await page.evaluate(visibility => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

test('the other device shows new spending when visible again and while open, keeping its unsaved diary edits', async ({
  page,
  browser,
}) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('실시간 동기화 시험');
  await page.getByLabel('이메일', { exact: true }).fill(`live-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);
  await expect(page.locator('.big-money')).toHaveText('0원');

  const otherContext = await browser.newContext({
    baseURL: e2eOrigin(),
    viewport: page.viewportSize() ?? undefined,
  });

  try {
    await otherContext.addCookies(await page.context().cookies());
    const other = await otherContext.newPage();
    await other.clock.install();
    await other.goto('/');
    await expect(other.locator('.big-money')).toHaveText('0원');

    await other.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
    await other.getByRole('combobox', { name: '테마', exact: true }).selectOption('sage');
    await showAs(other, 'hidden');

    await record(page, 'LIVE SYNC CAFE', '4000');
    await expect(page.locator('.big-money')).toHaveText('4,000원');

    // Polling stopped while hidden and restarts 30 s after showing, so this read can only be the visible-again refresh.
    const visibleAgainRead = other.waitForRequest(isTransactionsRead, { timeout: 10_000 });
    await other.clock.fastForward(pastVisibleAgainQuietMs);
    await showAs(other, 'visible');
    await visibleAgainRead;
    await expect(other.locator('.big-money')).toHaveText('4,000원');
    await expect(other.locator('.app')).toHaveClass(/theme-sage/);
    await expect(other.getByRole('button', { name: '변경 저장', exact: true })).toBeVisible();

    await record(page, 'LIVE SYNC BAKERY', '2500');
    await other.clock.fastForward(pollIntervalMs);
    await expect(other.locator('.big-money')).toHaveText('6,500원');
    await expect(other.locator('.app')).toHaveClass(/theme-sage/);
  } finally {
    await otherContext.close();
  }
});

test("a poll brings the other device's saved diary design and new rows without dropping unsaved people edits", async ({
  page,
  browser,
}) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('동기화 편집 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`live-edit-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);
  await record(page, 'PEOPLE EDIT CAFE', '1200');

  const otherContext = await browser.newContext({
    baseURL: e2eOrigin(),
    viewport: page.viewportSize() ?? undefined,
  });

  try {
    await otherContext.addCookies(await page.context().cookies());
    const other = await otherContext.newPage();
    await other.clock.install();
    await other.goto('/');
    await expect(other.locator('.big-money')).toHaveText('1,200원');

    await page.getByRole('button', { name: '다이어리 꾸미기', exact: true }).click();
    await page.getByRole('combobox', { name: '테마', exact: true }).selectOption('peach');
    await page.getByRole('button', { name: '변경 저장', exact: true }).click();
    await expect(page.getByText('다이어리를 저장했어요.')).toBeVisible();

    await other.clock.fastForward(pollIntervalMs);
    await expect(other.locator('.app')).toHaveClass(/theme-peach/);

    await other.getByRole('button', { name: '소비 내역', exact: true }).first().click();
    await other.getByLabel('PEOPLE EDIT CAFE 사람 정보 수정', { exact: true }).click();
    const payer = other.getByLabel('PEOPLE EDIT CAFE 카드 소유자', { exact: true });
    await payer.selectOption({ label: '미확인' });
    await expect(other.getByText(/카드: 미확인/)).toBeVisible();

    await record(page, 'PEOPLE EDIT BAKERY', '800');
    await other.clock.fastForward(pollIntervalMs);
    await expect(other.getByText('PEOPLE EDIT BAKERY').first()).toBeVisible();
    await expect(payer).toHaveValue('');
    await expect(other.getByText(/카드: 미확인/)).toBeVisible();
  } finally {
    await otherContext.close();
  }
});

test('a poll the server refuses signs out without loading the ledger, and signing back in shows loading, not the unavailable alert', async ({
  page,
}) => {
  const unavailableShown = await recordUnavailableLedgerScreens(page);
  await page.clock.install();
  const email = `relogin-${crypto.randomUUID()}@example.test`;
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('재로그인 시험');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);
  await expect(page.locator('.big-money')).toHaveText('0원');

  // The next poll's first read is refused, and so is the session check it leads to; later reads are held.
  await page.route('**/api/me', route =>
    route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'unauthorised' }),
    }),
  );
  let ledgerReads: 'refuse' | 'hold' | 'pass' = 'refuse';
  const heldReads: Route[] = [];
  let interceptedTransactionsReads = 0;
  await page.route('**/api/groups/*/**', async route => {
    if (route.request().method() !== 'GET' || ledgerReads === 'pass') {
      await route.continue();
      return;
    }

    if (isTransactionsRead(route.request())) interceptedTransactionsReads++;

    if (ledgerReads === 'hold') {
      heldReads.push(route);
      return;
    }

    ledgerReads = 'hold';
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'unauthorised' }),
    });
  });

  await page.clock.fastForward(pollIntervalMs);
  await expect(page.locator('.auth-form form')).toBeVisible();
  await page.unroute('**/api/me');
  // Only the poll read transactions: signing out left no ledger to load.
  expect(interceptedTransactionsReads).toBe(1);
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  ledgerReads = 'pass';
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.locator('.big-money')).toHaveText('0원');
  await expect(unavailableShown).toHaveCount(0);

  for (const route of heldReads) await route.abort();
});

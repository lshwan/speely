import { test, expect, type Page } from '@playwright/test';
import { sessionRecheckDelaysMs } from '../../app/account/session-recheck';
import { submitRegistration, showSignUp } from './helpers/registration';
import { e2eOrigin } from './helpers/e2e-servers';
import { expectLedgerViews } from './helpers/ledger-views';
import { rememberedSessionOwner } from './helpers/remembered-session';
import { registerSyntheticAccount } from './helpers/ledger-accounts';

/** Headless tabs never hide; report the state the way a backgrounded tab or app would. */
async function showAs(page: Page, state: 'visible' | 'hidden'): Promise<void> {
  await page.evaluate(visibility => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

for (const revoked of [false, true])
  test(`startup reconnect revalidates the actual session (revoked=${revoked})`, async ({
    page,
  }) => {
    await page.goto('/');
    await showSignUp(page);
    await page.getByLabel('이름', { exact: true }).fill('연결 복구 시험');
    await page
      .getByLabel('이메일', { exact: true })
      .fill(`reconnect-${crypto.randomUUID()}@example.test`);
    await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
    await submitRegistration(page);
    await expect(page.locator('.big-money')).toHaveText('0원');
    const me = await (await page.request.get('/api/me')).json();
    // The sign-out notice needs the device to remember this session before the offline restart.
    await expect.poll(() => rememberedSessionOwner(page)).toBe(me.user.id);

    let offline = true,
      recoveryRequests = 0;

    let release: () => void = () => {};
    const held = new Promise<void>(resolve => {
      release = resolve;
    });

    await page.route('**/api/me', async route => {
      if (offline) return route.abort('internetdisconnected');

      recoveryRequests++;
      await held;
      await route.continue();
    });

    await page.reload();
    await expect(page.getByRole('alert')).toContainText('로그인 상태를 확인할 수 없어요');

    if (revoked)
      expect(
        (
          await page.request.post('/api/auth/logout', {
            headers: { origin: e2eOrigin(), 'x-csrf-token': me.csrf },
          })
        ).status(),
      ).toBe(200);

    offline = false;

    // Repeated network events must not create overlapping session requests.
    await page.evaluate(() => {
      for (let i = 0; i < 5; i++) window.dispatchEvent(new Event('online'));
    });

    await expect.poll(() => recoveryRequests).toBe(1);
    await expect(page.locator('.big-money')).toHaveCount(0);
    release();

    if (revoked) {
      await expect(
        page.locator('.auth-form form').getByRole('button', { name: '로그인', exact: true }),
      ).toBeVisible();
      await expect(page.getByRole('status')).toContainText('로그인이 끝나 로그아웃됐어요.');
    } else {
      await expect(page.locator('.big-money')).toHaveText('0원');
      await expectLedgerViews(page, { state: { rows: [] }, viewer: '연결 복구 시험' });
      await expect(page.getByRole('alert')).toHaveCount(0);
    }

    expect(recoveryRequests).toBe(1);
  });

// The page's clock runs on while the pause is requested; pausing a moment ahead never lands in its past.
const pauseMarginMs = 250;

const shortestRecheckWaitMs = Math.min(...sessionRecheckDelaysMs);

type UnreachableServer = { reachable: boolean; sessionChecks: number };

/** Signs in, then restarts the app with the session check failing until `reachable` is set; the page clock is paused. */
async function restartWithServerUnreachable(page: Page): Promise<UnreachableServer> {
  await page.clock.install();
  const account = await registerSyntheticAccount(page.request, '저절로 복구');
  await page.goto('/');
  await expect(page.locator('.big-money')).toHaveText('0원');
  await expect.poll(() => rememberedSessionOwner(page)).toBe(account.userId);

  const server = { reachable: false, sessionChecks: 0 };
  await page.route('**/api/me', route => {
    server.sessionChecks++;
    return server.reachable ? route.continue() : route.abort('internetdisconnected');
  });
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('로그인 상태를 확인할 수 없어요');
  await page.clock.pauseAt(await page.evaluate(marginMs => Date.now() + marginMs, pauseMarginMs));
  return server;
}

test('the session is checked again on its own when the connection is already back', async ({
  page,
}) => {
  const server = await restartWithServerUnreachable(page);

  server.reachable = true;

  // Small steps: a jump past the request timeout would abort the check it just started.
  await expect(async () => {
    await page.clock.fastForward(shortestRecheckWaitMs);
    await expect(page.locator('.big-money')).toHaveText('0원', { timeout: 1000 });
  }).toPass();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('returning to the foreground checks the session again', async ({ page }) => {
  const server = await restartWithServerUnreachable(page);
  const checksBeforeForeground = server.sessionChecks;

  server.reachable = true;
  await showAs(page, 'hidden');
  await showAs(page, 'visible');

  await expect(page.locator('.big-money')).toHaveText('0원');
  expect(server.sessionChecks - checksBeforeForeground).toBe(1);
});

import { test, expect, type Page } from '@playwright/test';
import { sessionRecheckDelaysMs } from '../../app/account/session-recheck';
import { submitRegistration, showSignUp } from './helpers/registration';
import { e2eOrigin } from './helpers/e2e-servers';
import { expectLedgerViews } from './helpers/ledger-views';
import { forgetRememberedSession, rememberedSessionOwner } from './helpers/remembered-session';
import { showAs } from './helpers/app-visibility';
import { registerSyntheticAccount } from './helpers/ledger-accounts';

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

const longestRecheckWaitMs = Math.max(...sessionRecheckDelaysMs);

/** What the restarted app shows while it cannot reach the server: the offline start, or only the error. */
type UnreachableScreen = 'offline-start' | 'connection-error';

type UnreachableRestart = {
  screen: UnreachableScreen;
  /** Whether the app restarts shown, or hidden as when the user switched away while it started. */
  shown: 'foreground' | 'background';
};

type UnreachableServer = {
  reachable: boolean;
  sessionChecks: number;
  /** While set, a failing session check waits for it before it fails. */
  stall: Promise<void> | null;
};

function hideDocument(): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
}

/** Signs in, then restarts the app with the session check failing until `reachable` is set; the page clock is paused. */
async function restartWithServerUnreachable(
  page: Page,
  { screen, shown }: UnreachableRestart,
): Promise<UnreachableServer> {
  await page.clock.install();
  const account = await registerSyntheticAccount(page.request, '저절로 복구');
  await page.goto('/');
  await expect(page.locator('.big-money')).toHaveText('0원');
  await expect.poll(() => rememberedSessionOwner(page)).toBe(account.userId);
  if (screen === 'connection-error') await forgetRememberedSession(page);

  const server: UnreachableServer = { reachable: false, sessionChecks: 0, stall: null };
  await page.route('**/api/me', async route => {
    server.sessionChecks++;
    if (server.reachable) return route.continue();
    if (server.stall) await server.stall;
    return route.abort('internetdisconnected');
  });
  if (shown === 'background') await page.addInitScript(hideDocument);
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('로그인 상태를 확인할 수 없어요');
  await page.clock.pauseAt(await page.evaluate(marginMs => Date.now() + marginMs, pauseMarginMs));
  return server;
}

/** Steps the paused clock until `reached` holds; a jump past the request timeout would abort the check it just started. */
async function stepClockUntil(page: Page, reached: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await page.clock.fastForward(shortestRecheckWaitMs);
    await reached();
  }).toPass();
}

for (const screen of ['offline-start', 'connection-error'] as const)
  test(`the session is checked again on its own when the connection is already back (${screen})`, async ({
    page,
  }) => {
    const server = await restartWithServerUnreachable(page, { screen, shown: 'foreground' });

    let failStalledCheck = () => {};
    server.stall = new Promise(resolve => {
      failStalledCheck = resolve;
    });
    const checksBeforeStall = server.sessionChecks;
    await stepClockUntil(page, async () => {
      expect(server.sessionChecks).toBeGreaterThan(checksBeforeStall);
    });
    // A check running on its own leaves the screen and its retry button in place.
    await expect(page.getByRole('alert')).toContainText('로그인 상태를 확인할 수 없어요');
    await expect(page.getByRole('button', { name: '연결 다시 시도', exact: true })).toBeVisible();

    server.reachable = true;
    server.stall = null;
    failStalledCheck();
    await stepClockUntil(page, () =>
      expect(page.locator('.big-money')).toHaveText('0원', { timeout: 1000 }),
    );
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

for (const shown of ['foreground', 'background'] as const)
  test(`returning to the foreground checks the session again (wait began in the ${shown})`, async ({
    page,
  }) => {
    const server = await restartWithServerUnreachable(page, { screen: 'offline-start', shown });
    const checksBeforeForeground = server.sessionChecks;

    server.reachable = true;
    if (shown === 'foreground') await showAs(page, 'hidden');
    await showAs(page, 'visible');

    await expect(page.locator('.big-money')).toHaveText('0원');
    expect(server.sessionChecks - checksBeforeForeground).toBe(1);
  });

// Bounds how surely a check that should not happen is caught; with the bound in place it passes at any speed.
const quietSettleMs = 500;

/** Steps through every automatic wait after `checksBefore`, then checks nothing more reaches the server. */
async function runOutAutomaticChecks(
  page: Page,
  server: UnreachableServer,
  checksBefore: number,
): Promise<void> {
  for (const [index, delayMs] of sessionRecheckDelaysMs.entries())
    await expect(async () => {
      await page.clock.fastForward(delayMs);
      expect(server.sessionChecks).toBeGreaterThan(checksBefore + index);
    }).toPass();
  for (let i = 0; i < 4; i++) await page.clock.fastForward(longestRecheckWaitMs);
  await page.waitForTimeout(quietSettleMs);
  expect(server.sessionChecks).toBe(checksBefore + sessionRecheckDelaysMs.length);
}

test('automatic checks stop after the last wait, and a reconnect or a tap starts them again', async ({
  page,
}) => {
  const server = await restartWithServerUnreachable(page, {
    screen: 'connection-error',
    shown: 'foreground',
  });
  await runOutAutomaticChecks(page, server, server.sessionChecks);

  const checksBeforeReconnect = server.sessionChecks;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await stepClockUntil(page, async () => {
    expect(server.sessionChecks).toBeGreaterThan(checksBeforeReconnect);
  });
  await runOutAutomaticChecks(page, server, checksBeforeReconnect + 1);

  const checksBeforeTap = server.sessionChecks;
  await page.getByRole('button', { name: '연결 다시 시도', exact: true }).click();
  await stepClockUntil(page, async () => {
    expect(server.sessionChecks).toBeGreaterThan(checksBeforeTap);
  });
  await expect(page.getByRole('alert')).toContainText('로그인 상태를 확인할 수 없어요');
  server.reachable = true;
  await stepClockUntil(page, () =>
    expect(page.locator('.big-money')).toHaveText('0원', { timeout: 1000 }),
  );
});

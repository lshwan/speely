import { test, expect, type Page } from '@playwright/test';
import { e2eOrigin } from './helpers/e2e-servers';
import { registerWithRetry } from './helpers/registration';
import {
  registerSyntheticAccount,
  syntheticPassword,
  type SyntheticAccount,
} from './helpers/ledger-accounts';

const sessionEndedNotice = '로그인이 끝나 로그아웃됐어요. 다시 로그인해 주세요.';

/** A password change made with this page's session ends that session for the page, as one made elsewhere does. */
async function changePasswordElsewhere(page: Page, account: SyntheticAccount) {
  const otherDevice = await page.context().browser()?.newContext({ baseURL: e2eOrigin() });
  if (!otherDevice) throw new Error('The page has no browser to open another device in');
  try {
    await otherDevice.addCookies(await page.context().cookies());
    // Password changes share the slot's address limit; a refused attempt changed nothing.
    await registerWithRetry(() =>
      otherDevice.request.post(`${e2eOrigin()}/api/auth/password`, {
        headers: { origin: e2eOrigin(), 'x-csrf-token': account.csrf },
        data: { currentPassword: syntheticPassword, newPassword: 'changed-password-456!' },
      }),
    );
  } finally {
    await otherDevice.close();
  }
}

async function openSignedIn(page: Page, name: string): Promise<SyntheticAccount> {
  const account = await registerSyntheticAccount(page.request, name);
  await page.goto('/');
  await expect(page.locator('.big-money')).toHaveText('0원');
  return account;
}

/** The ids a relaunch reads to tell an ended session from a device that never signed in. */
async function rememberedSessionOwner(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const lastSession = await import('/app/offline/last-session.ts' as string);
    const stored = await lastSession.readLastSession();
    return stored?.ownerId ?? null;
  });
}

function signInForm(page: Page) {
  return page.locator('.auth-form form').getByRole('button', { name: '로그인', exact: true });
}

test('a request the server refuses after a password change elsewhere leads the open app to sign-in, saying so once', async ({
  page,
  isMobile,
}) => {
  const account = await openSignedIn(page, '세션 종료 시험');
  await changePasswordElsewhere(page, account);

  // Settings asks the server for the email status, which the ended session cannot read.
  await page.getByRole('button', { name: isMobile ? '설정 열기' : '설정', exact: true }).click();

  await expect(signInForm(page)).toBeVisible();
  await expect(page.getByRole('status')).toHaveText(sessionEndedNotice);
  await expect(page.getByRole('heading', { name: '내 계정', exact: true })).toHaveCount(0);
});

test('a relaunch after the session ended elsewhere opens the sign-in form and says why', async ({
  page,
}) => {
  const account = await openSignedIn(page, '재시작 세션 종료');
  await expect.poll(() => rememberedSessionOwner(page)).toBe(account.userId);
  await changePasswordElsewhere(page, account);

  await page.reload();

  await expect(signInForm(page)).toBeVisible();
  await expect(page.getByRole('status')).toHaveText(sessionEndedNotice);
});

test('signing out of a session the server already ended still lands on the sign-in form', async ({
  page,
  isMobile,
}) => {
  const account = await openSignedIn(page, '종료된 세션 로그아웃');
  // Settings' own email check would end the session first; this case is about the sign-out button.
  await page.route('**/api/account/email-verification', route => route.abort());
  await page.getByRole('button', { name: isMobile ? '설정 열기' : '설정', exact: true }).click();
  await changePasswordElsewhere(page, account);

  await page.getByRole('button', { name: '이 계정에서 로그아웃', exact: true }).click();

  await expect(page.locator('.auth-form form')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

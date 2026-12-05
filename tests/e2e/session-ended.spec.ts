import { test, expect, type Browser, type Page } from '@playwright/test';
import { e2eOrigin } from './helpers/e2e-servers';
import {
  registerSyntheticAccount,
  signInAgain,
  syntheticPassword,
  type SyntheticAccount,
} from './helpers/ledger-accounts';

const sessionEndedNotice = '로그인이 끝나 로그아웃됐어요. 다시 로그인해 주세요.';

/** A password change on another device ends every other session, this page's included. */
async function changePasswordElsewhere(browser: Browser, account: SyntheticAccount) {
  const otherDevice = await browser.newContext({ baseURL: e2eOrigin() });
  try {
    const signedIn = await signInAgain(otherDevice.request, account);
    const response = await otherDevice.request.post(`${e2eOrigin()}/api/auth/password`, {
      headers: { origin: e2eOrigin(), 'x-csrf-token': signedIn.csrf },
      data: { currentPassword: syntheticPassword, newPassword: 'changed-password-456!' },
    });
    expect(response.status()).toBe(200);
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

function signInForm(page: Page) {
  return page.locator('.auth-form form').getByRole('button', { name: '로그인', exact: true });
}

test('a request the server refuses after a password change elsewhere leads the open app to sign-in, saying so once', async ({
  page,
  browser,
  isMobile,
}) => {
  const account = await openSignedIn(page, '세션 종료 시험');
  await changePasswordElsewhere(browser, account);

  // Settings asks the server for the email status, which the ended session cannot read.
  await page.getByRole('button', { name: isMobile ? '설정 열기' : '설정', exact: true }).click();

  await expect(signInForm(page)).toBeVisible();
  await expect(page.getByRole('status')).toHaveText(sessionEndedNotice);
  await expect(page.getByRole('heading', { name: '내 계정', exact: true })).toHaveCount(0);
});

test('a relaunch after the session ended elsewhere opens the sign-in form and says why', async ({
  page,
  browser,
}) => {
  const account = await openSignedIn(page, '재시작 세션 종료');
  await changePasswordElsewhere(browser, account);

  await page.reload();

  await expect(signInForm(page)).toBeVisible();
  await expect(page.getByRole('status')).toHaveText(sessionEndedNotice);
});

test('signing out of a session the server already ended still lands on the sign-in form', async ({
  page,
  browser,
}) => {
  const account = await openSignedIn(page, '종료된 세션 로그아웃');
  await changePasswordElsewhere(browser, account);

  await page
    .getByRole('button', { name: /로그아웃/ })
    .filter({ visible: true })
    .first()
    .click();

  await expect(page.locator('.auth-form form')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

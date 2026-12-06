import { test, expect } from '@playwright/test';
import { authForm, ensureSignedOut } from '../device/helpers/account-screens';
import { webDevice } from '../device/helpers/devices';
import { deleteAccount, registerSyntheticAccount } from './helpers/ledger-accounts';

// The device suites start each case with ensureSignedOut from whatever screen the last case left.
test('a case starting on a ledger whose account the last case deleted reaches the sign-in form', async ({
  page,
}) => {
  const account = await registerSyntheticAccount(page.request, '지난 사례 계정');
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: '소비 가져오기', exact: true }).first(),
  ).toBeVisible();
  await deleteAccount(page.request, account);

  await ensureSignedOut(webDevice(page));

  await expect(authForm(page)).toBeVisible();
});

test('a case starting on a live session signs it out', async ({ page }) => {
  await registerSyntheticAccount(page.request, '살아 있는 세션');
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: '소비 가져오기', exact: true }).first(),
  ).toBeVisible();

  await ensureSignedOut(webDevice(page));

  await expect(authForm(page)).toBeVisible();
  await page.reload();
  await expect(authForm(page)).toBeVisible();
});

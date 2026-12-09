import { expect } from '@playwright/test';
import {
  expectSignInRefused,
  openSettingsSection,
  signIn,
  signOut,
  waitForStart,
  type SyntheticAccount,
} from '../../device/helpers/account-screens';
import type { Device } from '../../device/helpers/devices';
import { recordManually } from '../../device/helpers/ledger-screens';
import { expectLedgerViews, recordedRow } from '../../device/helpers/ledger-views';
import type { DevicePair } from '../helpers/device-pair';
import { newPassword, type AccountRegistry } from '../helpers/synthetic-accounts';

// Steps shared by the web and phone cases: a password change and the sessions it ends.

async function changePassword(
  device: Device,
  { from, to }: { from: string; to: string },
): Promise<void> {
  await openSettingsSection(device, '비밀번호 변경');
  const page = device.page();
  const panel = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '비밀번호 변경', exact: true }) });
  await panel.getByLabel('현재 비밀번호', { exact: true }).fill(from);
  await panel.getByLabel('새 비밀번호', { exact: true }).fill(to);
  await panel.getByLabel('새 비밀번호 확인', { exact: true }).fill(to);
  await device.press(panel.getByRole('button', { name: '비밀번호 변경하기', exact: true }));
  await expect(panel.getByRole('status')).toHaveText(
    '비밀번호를 변경했어요. 다른 기기에서는 새 비밀번호로 로그인해 주세요.',
  );
}

/**
 * A password changed on the actor ends the observer's session, which only the new password restores; the actor
 * stays signed in across a restart and signs in again with the new password.
 */
export async function changePasswordEndingOtherSession(
  { actor, observer }: DevicePair,
  { account, accounts }: { account: SyntheticAccount; accounts: AccountRegistry },
): Promise<void> {
  const pharmacy = {
    merchant: '비밀번호 변경 약국',
    issuer: '시험카드',
    amountWon: 6600,
    category: '의료',
  };
  await recordManually(actor, pharmacy);
  const rows = [recordedRow(account.name, pharmacy)];

  const changed = accounts.passwordChanging(account, newPassword());
  await changePassword(actor, { from: account.password, to: changed.password });

  await observer.restart();
  expect(await waitForStart(observer)).toBe('signed-out');
  await expectSignInRefused(observer, account);
  await signIn(observer, changed);
  await expectLedgerViews(observer, { state: { rows }, viewer: account.name });

  await actor.restart();
  expect(await waitForStart(actor)).toBe('signed-in');
  await signOut(actor);
  await expectSignInRefused(actor, account);
  await signIn(actor, changed);
  await expectLedgerViews(actor, { state: { rows }, viewer: account.name });
}

import {
  ensureSignedOut,
  expectSignInRefused,
  openSettings,
  signIn,
  signInToVerifyEmail,
  signOut,
  signUp,
  waitForStart,
  type SyntheticAccount,
} from '../../device/helpers/account-screens';
import type { Device } from '../../device/helpers/devices';
import { recordManually } from '../../device/helpers/ledger-screens';
import {
  expectLedgerViews,
  expectLedgerViewsOnBoth,
  recordedRow,
} from '../../device/helpers/ledger-views';
import { expect, test } from '../helpers/acceptance-test';
import { newPassword } from '../helpers/synthetic-accounts';

// Sign-up, sign-in, sessions on two browsers, password change, email verification and recovery through real mail.

async function changePassword(
  device: Device,
  { from, to }: { from: string; to: string },
): Promise<void> {
  await openSettings(device);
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

test('[W02] signs up, signs out and back in, refuses a wrong password, keeps the session across a reload, and a second browser shares the spending', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const account = accounts.create('계정 시험');
  await signUp(onWeb, account);
  const cafe = {
    merchant: '계정 시험 카페',
    issuer: '시험카드',
    amountWon: 4800,
    category: '카페',
  };
  await recordManually(onWeb, cafe);
  const rows = [recordedRow(account.name, cafe)];

  await signOut(onWeb);
  await expectSignInRefused(onWeb, { email: account.email, password: newPassword() });
  await signIn(onWeb, account);
  await expectLedgerViews(onWeb, { state: { rows }, viewer: account.name });
  await onWeb.restart();
  expect(await waitForStart(onWeb)).toBe('signed-in');

  const second = await openWeb();
  await signIn(second, account);
  const bookstore = {
    merchant: '계정 시험 서점',
    issuer: '시험카드',
    amountWon: 15000,
    category: '문화',
  };
  await recordManually(second, bookstore);
  rows.push(recordedRow(account.name, bookstore));
  await expectLedgerViewsOnBoth(
    { actor: second, observer: onWeb },
    { state: { rows }, viewer: account.name },
  );

  await signOut(second);
  await onWeb.restart();
  expect(await waitForStart(onWeb)).toBe('signed-in');
});

test("[W03] a password change ends the other browser's session and only the new password signs in", async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const account = accounts.create('비밀번호 변경');
  await signUp(onWeb, account);
  const pharmacy = {
    merchant: '비밀번호 변경 약국',
    issuer: '시험카드',
    amountWon: 6600,
    category: '의료',
  };
  await recordManually(onWeb, pharmacy);
  const other = await openWeb();
  await signIn(other, account);

  const password = newPassword();
  await changePassword(onWeb, { from: account.password, to: password });
  const changed = accounts.passwordChanged(account, password);

  await other.restart();
  expect(await waitForStart(other)).toBe('signed-out');
  await expectSignInRefused(other, account);
  await signIn(other, changed);
  await expectLedgerViews(other, {
    state: { rows: [recordedRow(account.name, pharmacy)] },
    viewer: account.name,
  });
  await onWeb.restart();
  expect(await waitForStart(onWeb)).toBe('signed-in');
});

test('[W04] verifies the email from a really mailed link, then recovers a forgotten password the same way', async ({
  onWeb,
  openWeb,
  accounts,
  mailbox,
}) => {
  const account = accounts.create('메일 인증');
  await signUp(onWeb, account);

  await openSettings(onWeb);
  const page = onWeb.page();
  const verification = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '이메일 인증', exact: true }) });
  await verification
    .getByLabel('인증 요청용 현재 비밀번호', { exact: true })
    .fill(account.password);
  await onWeb.press(verification.getByRole('button', { name: '인증 메일 요청', exact: true }));
  await expect(verification.getByRole('status')).toHaveText(
    '가입 이메일로 인증 메일을 보냈어요. 30분 안에 링크를 열고 인증을 완료해 주세요.',
  );

  // The link opens in a browser that is not signed in, as a mail app would open it.
  const verifyToken = await mailbox.awaitToken({ kind: 'verify', to: account.email });
  const linkBrowser = await openWeb();
  await linkBrowser.page().goto(`/#verify=${verifyToken}`);
  await linkBrowser.press(await signInToVerifyEmail(linkBrowser, account));
  await expect(
    linkBrowser.page().getByRole('status').filter({ hasText: '이메일 인증을 완료했어요.' }),
  ).toBeVisible();
  await onWeb.restart();
  await openSettings(onWeb);
  await expect(page.getByRole('status').filter({ hasText: '이메일 인증 완료' })).toBeVisible();

  await ensureSignedOut(onWeb);
  await onWeb.press(page.getByRole('button', { name: '비밀번호를 잊으셨나요?', exact: true }));
  await page.getByLabel('가입 이메일', { exact: true }).fill(account.email);
  await onWeb.press(page.getByRole('button', { name: '복구 안내 요청', exact: true }));
  await expect(
    page.getByRole('status').filter({ hasText: '인증된 계정이면 복구 안내를 보내드립니다.' }),
  ).toBeVisible();

  const recoverToken = await mailbox.awaitToken({ kind: 'recover', to: account.email });
  const recoveryBrowser = await openWeb();
  const linkPage = recoveryBrowser.page();
  await linkPage.goto(`/#recover=${recoverToken}`);
  const password = newPassword();
  await linkPage.getByLabel('새 비밀번호', { exact: true }).fill(password);
  await linkPage.getByLabel('새 비밀번호 확인', { exact: true }).fill(password);
  await recoveryBrowser.press(
    linkPage.getByRole('button', { name: '새 비밀번호 저장', exact: true }),
  );
  await expect(linkPage.getByRole('status')).toHaveText(
    '비밀번호를 변경했어요. 새 비밀번호로 다시 로그인해 주세요.',
  );
  const recovered: SyntheticAccount = accounts.passwordChanged(account, password);

  await onWeb.restart();
  await expectSignInRefused(onWeb, account);
  await signIn(onWeb, recovered);
  await expectLedgerViews(onWeb, { state: { rows: [] }, viewer: account.name });
});

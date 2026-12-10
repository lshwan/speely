import { expect } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import {
  authForm,
  annotateRunningTest,
  ensureSignedOut,
  expectSignInRefused,
  openSettingsSection,
  sharedAccount,
  signIn,
  signInToVerifyEmail,
  signOut,
  signUp,
  syntheticAccount,
  waitForStart,
  type SyntheticAccount,
} from './helpers/account-screens';
import { deviceRunFilePath } from './helpers/device-settings';
import { devicesFor, startingDevices, type Device } from './helpers/devices';
import { recordManually } from './helpers/ledger-screens';
import { expectLedgerViews, expectLedgerViewsOnBoth, recordedRow } from './helpers/ledger-views';
import { latestMail, type CapturedMail } from './helpers/mail-outbox';
import { test, type PhoneSession } from './helpers/phone-session';
import { expireSessions } from './helpers/test-ledger';

// Sign-up, sign-in, sessions across the phone and the web, password change, expiry, email verification and recovery,
// each started on either device.

const mailTimeoutMs = 15000;

async function changePassword(
  device: Device,
  { from, to }: { from: string; to: string },
): Promise<void> {
  await openSettingsSection(device, '비밀번호 변경');
  const panel = device
    .page()
    .locator('section')
    .filter({ has: device.page().getByRole('heading', { name: '비밀번호 변경', exact: true }) });
  await panel.getByLabel('현재 비밀번호', { exact: true }).fill(from);
  await panel.getByLabel('새 비밀번호', { exact: true }).fill(to);
  await panel.getByLabel('새 비밀번호 확인', { exact: true }).fill(to);
  await device.press(panel.getByRole('button', { name: '비밀번호 변경하기', exact: true }));
  await expect(panel.getByRole('status')).toHaveText(
    '비밀번호를 변경했어요. 다른 기기에서는 새 비밀번호로 로그인해 주세요.',
  );
}

async function mailFor(
  phone: PhoneSession,
  query: Pick<CapturedMail, 'kind' | 'to'>,
): Promise<CapturedMail> {
  const outbox = deviceRunFilePath(phone.settings.databasePath, 'mail');
  await expect.poll(() => latestMail(outbox, query), { timeout: mailTimeoutMs }).toBeDefined();
  const mail = await latestMail(outbox, query);
  if (!mail) throw new Error(`no ${query.kind} mail was sent`);
  return mail;
}

function newPassword(): string {
  return randomBytes(12).toString('base64url');
}

for (const startedOn of startingDevices) {
  test(`signs up, signs out and back in, refuses a wrong password, and stays signed in across a restart (on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const { actor } = devicesFor(startedOn, { onPhone, onWeb });
    const account = syntheticAccount('계정 시험');
    await signUp(actor, account);
    const cafe = {
      merchant: '계정 시험 카페',
      issuer: '시험카드',
      amountWon: 4800,
      category: '카페',
    };
    await recordManually(actor, cafe);
    const state = { rows: [recordedRow(account.name, cafe)] };

    await signOut(actor);
    await expectSignInRefused(actor, { email: account.email, password: newPassword() });
    await signIn(actor, account);
    await expectLedgerViews(actor, { state, viewer: account.name });

    await actor.restart();
    expect(await waitForStart(actor)).toBe('signed-in');
    await expectLedgerViews(actor, { state, viewer: account.name });
  });

  test(`the same account on the other device sees and adds to the spending, and signing out there keeps this device signed in (signed up on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const { actor, observer } = devices;
    const account = syntheticAccount('두 기기');
    await signUp(actor, account);
    const snack = {
      merchant: '두 기기 분식',
      issuer: '시험카드',
      amountWon: 9100,
      category: '식비',
    };
    await recordManually(actor, snack);
    await signIn(observer, account);
    await expectLedgerViews(observer, {
      state: { rows: [recordedRow(account.name, snack)] },
      viewer: account.name,
    });

    const bookstore = {
      merchant: '두 기기 서점',
      issuer: '시험카드',
      amountWon: 15000,
      category: '문화',
    };
    await recordManually(observer, bookstore);
    const rows = [recordedRow(account.name, snack), recordedRow(account.name, bookstore)];
    await expectLedgerViewsOnBoth(
      { actor: observer, observer: actor },
      { state: { rows }, viewer: account.name },
    );

    await signOut(observer);
    await actor.restart();
    expect(await waitForStart(actor)).toBe('signed-in');
    await expectLedgerViews(actor, { state: { rows }, viewer: account.name });
  });

  test(`a password change ends the other device's session and only the new password signs in (changed on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const { actor, observer } = devicesFor(startedOn, { onPhone, onWeb });
    const account = syntheticAccount('비밀번호 변경');
    await signUp(actor, account);
    const pharmacy = {
      merchant: '비밀번호 변경 약국',
      issuer: '시험카드',
      amountWon: 6600,
      category: '의료',
    };
    await recordManually(actor, pharmacy);
    await signIn(observer, account);

    const changed: SyntheticAccount = { ...account, password: newPassword() };
    await changePassword(actor, { from: account.password, to: changed.password });

    await observer.restart();
    expect(await waitForStart(observer)).toBe('signed-out');
    await expectSignInRefused(observer, account);
    await signIn(observer, changed);
    await expectLedgerViews(observer, {
      state: { rows: [recordedRow(account.name, pharmacy)] },
      viewer: account.name,
    });

    await actor.restart();
    expect(await waitForStart(actor)).toBe('signed-in');
  });

  test(`a password change elsewhere sends the still-open other device to sign-in without a relaunch, and says so (changed on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const { actor, observer } = devicesFor(startedOn, { onPhone, onWeb });
    const account = syntheticAccount('열린 세션 종료');
    await signUp(actor, account);
    await signIn(observer, account);

    const changed: SyntheticAccount = { ...account, password: newPassword() };
    await changePassword(actor, { from: account.password, to: changed.password });

    // No restart: the staging suite moves on from whatever the last case left open.
    const page = observer.page();
    const settings = page
      .getByRole('button', { name: '설정 열기', exact: true })
      .or(page.getByRole('button', { name: '설정', exact: true }))
      .filter({ visible: true });
    await observer.press(settings);
    await expect(authForm(page)).toBeVisible();
    await expect(page.getByRole('status')).toContainText('로그인이 끝나 로그아웃됐어요.');
    await signIn(observer, changed);
  });

  test(`an expired session sends the device back to sign-in, and signing in again restores the ledger (on the ${startedOn})`, async ({
    onPhone,
    onWeb,
    phone,
  }) => {
    const { actor } = devicesFor(startedOn, { onPhone, onWeb });
    const account = syntheticAccount('세션 만료');
    await signUp(actor, account);
    const pharmacy = {
      merchant: '세션 만료 약국',
      issuer: '시험카드',
      amountWon: 7700,
      category: '의료',
    };
    await recordManually(actor, pharmacy);

    expireSessions(phone.settings.databasePath, account.email);
    await actor.restart();
    expect(await waitForStart(actor)).toBe('signed-out');

    await signIn(actor, account);
    await expectLedgerViews(actor, {
      state: { rows: [recordedRow(account.name, pharmacy)] },
      viewer: account.name,
    });
  });

  test(`verifies the email from a mailed link, then recovers a forgotten password the same way (requested on the ${startedOn})`, async ({
    onPhone,
    onWeb,
    phone,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const { actor, observer } = devices;
    const account = await sharedAccount(devices, '메일 인증');

    await openSettingsSection(actor, '이메일 인증');
    const page = actor.page();
    const verification = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: '이메일 인증', exact: true }) });
    await verification
      .getByLabel('인증 요청용 현재 비밀번호', { exact: true })
      .fill(account.password);
    await actor.press(verification.getByRole('button', { name: '인증 메일 요청', exact: true }));
    await expect(verification.getByRole('status')).toHaveText(
      '가입 이메일로 인증 메일을 보냈어요. 30분 안에 링크를 열고 인증을 완료해 주세요.',
    );

    // The Android app registers no link handler, so a mail link opens the website: the web device plays that part.
    const verify = await mailFor(phone, { kind: 'verify', to: account.email });
    const web = onWeb.page();
    await ensureSignedOut(onWeb, annotateRunningTest);
    await web.goto(`/#verify=${verify.token}`);
    await onWeb.press(await signInToVerifyEmail(onWeb, account));
    await expect(
      web.getByRole('status').filter({ hasText: '이메일 인증을 완료했어요.' }),
    ).toBeVisible();

    for (const device of [actor, observer]) {
      await device.restart();
      await openSettingsSection(device, '이메일 인증');
      await expect(
        device.page().getByRole('status').filter({ hasText: '이메일 인증 완료' }),
      ).toBeVisible();
    }

    await ensureSignedOut(actor, annotateRunningTest);
    await actor.press(
      actor.page().getByRole('button', { name: '비밀번호를 잊으셨나요?', exact: true }),
    );
    await actor.page().getByLabel('가입 이메일', { exact: true }).fill(account.email);
    await actor.press(actor.page().getByRole('button', { name: '복구 안내 요청', exact: true }));
    await expect(
      actor
        .page()
        .getByRole('status')
        .filter({ hasText: '인증된 계정이면 복구 안내를 보내드립니다.' }),
    ).toBeVisible();

    const recover = await mailFor(phone, { kind: 'recover', to: account.email });
    const recovered: SyntheticAccount = { ...account, password: newPassword() };
    // When the web requested the recovery it is still on that form, already signed out.
    if (observer === onWeb) await ensureSignedOut(onWeb, annotateRunningTest);
    await web.goto(`/#recover=${recover.token}`);
    await web.getByLabel('새 비밀번호', { exact: true }).fill(recovered.password);
    await web.getByLabel('새 비밀번호 확인', { exact: true }).fill(recovered.password);
    await onWeb.press(web.getByRole('button', { name: '새 비밀번호 저장', exact: true }));
    await expect(web.getByRole('status')).toHaveText(
      '비밀번호를 변경했어요. 새 비밀번호로 다시 로그인해 주세요.',
    );
    await web.goto('/');

    for (const device of [actor, observer]) {
      await device.restart();
      expect(await waitForStart(device)).toBe('signed-out');
      await expectSignInRefused(device, account);
      await signIn(device, recovered);
      await expectLedgerViews(device, { state: { rows: [] }, viewer: account.name });
    }
  });
}

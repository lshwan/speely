import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { assertCaptureIdle } from '../../scripts/device/android/physical-device';
import { signUp, syntheticAccount, type SyntheticAccount } from './helpers/account-screens';
import {
  allowNotificationAccess,
  backupCaptureFiles,
  captureInbox,
  clearShellNotifications,
  configureCapture,
  disallowNotificationAccess,
  dismissPermissionDialog,
  expectFocusedWindow,
  grantSmsPermission,
  isNotificationAccessAllowed,
  isSmsAllowed,
  postCardNotification,
  returnToApp,
  revokeSmsPermission,
  saveConsentUnderOlderDisclosure,
  sendSpoofedSmsBroadcast,
  shellPackage,
  type CardNotification,
} from './helpers/capture-device';
import {
  capturePanel,
  expectInbox,
  expectPermissionLine,
  inboxRow,
  openCapturePanel,
  openReadResult,
  saveCaptureSettings,
  setCaptureOption,
} from './helpers/capture-screens';
import type { Device } from './helpers/devices';
import { registerDrafts } from './helpers/import-screens';
import { importDialog, seoulToday, wonText } from './helpers/ledger-screens';
import { attachPhoneScreen, test as deviceTest, type PhoneSession } from './helpers/phone-session';
import { accountIdOf, savedAmounts } from './helpers/test-ledger';

/** Switching capture off clears the captured messages of whichever account set it up last. */
async function switchCaptureOff(phone: PhoneSession): Promise<void> {
  const page = await phone.relaunch();
  const { ownerId } = await captureInbox(page);
  if (!ownerId) return;
  await configureCapture(page, {
    ownerId,
    enabled: false,
    autoRead: false,
    packages: [],
    senders: [],
  });
}

const test = deviceTest.extend<{ phoneCaptureState: void; syntheticNotifications: void }>({
  phoneCaptureState: [
    async ({ phone }, provideState, testInfo) => {
      const { adb } = phone;
      const inbox = await captureInbox(phone.page());
      // Capturing for a test account clears the store, which would erase the user's own unread messages.
      if (inbox.pending > 0)
        throw new Error(
          `The installed app holds ${inbox.pending} captured messages; read or clear them before running capture tests`,
        );

      const accessWasAllowed = await isNotificationAccessAllowed(adb);
      const smsWasAllowed = await isSmsAllowed(adb);
      const filesBackup = await backupCaptureFiles(adb);
      await disallowNotificationAccess(adb);
      try {
        await provideState();
      } finally {
        // Switching capture off relaunches the app, so the screen the test failed on is only there now.
        if (testInfo.status !== testInfo.expectedStatus)
          await attachPhoneScreen(phone, testInfo, 'device-screen-at-failure');
        try {
          await switchCaptureOff(phone);
        } finally {
          await filesBackup.restore();
          if (accessWasAllowed) await allowNotificationAccess(adb);
          else await disallowNotificationAccess(adb);
          if (smsWasAllowed && !(await isSmsAllowed(adb))) await grantSmsPermission(adb);
          if (!smsWasAllowed && (await isSmsAllowed(adb))) await revokeSmsPermission(adb);
          await phone.relaunch();
        }
        await assertCaptureIdle(adb.run);
      }
    },
    { auto: true },
  ],
  // Android drops a package's posts past its cap, and nothing else removes what a test posted.
  syntheticNotifications: [
    async ({ phone }, provideNotifications) => {
      await provideNotifications();
      await clearShellNotifications(phone.adb);
    },
    { auto: true },
  ],
});

const date = seoulToday();
// Long enough for the listener's work queue and one 10-second reader tick to act on what just arrived.
const quietPeriodMs = 15000;
const redeliveryTimeoutMs = 600000;
// A disclosure version older than the one the installed app shows.
const olderDisclosure = 'on-device-0';
// No card company sends from this number, so a real SMS can never match it.
const syntheticSender = '0000';

// A card issuer the extraction knows: an import cannot register a row without one.
const syntheticIssuer = '삼성카드';

function cardNotification(amountWon: number): CardNotification {
  return {
    tag: `speely-capture-${randomUUID()}`,
    title: `${syntheticIssuer} 승인`,
    text: `${wonText(amountWon)} 일시불 ${date} 13:05 캡처시험가게`,
  };
}

function quietPeriod(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, quietPeriodMs));
}

/** Select the shell package as the signed-in account's source; the picker lists launcher apps, which the shell is not. */
async function selectShellSource(
  phone: PhoneSession,
  onPhone: Device,
  account: SyntheticAccount,
): Promise<void> {
  await configureCapture(phone.page(), {
    ownerId: accountIdOf(phone.settings.databasePath, account.email),
    enabled: false,
    autoRead: false,
    packages: [shellPackage],
    senders: [],
  });
  // The panel reads the saved sources when it opens.
  await phone.relaunch();
  await openCapturePanel(onPhone);
}

/** Sign up, then switch capture on from the panel with notification access already allowed, and wait for the listener. */
async function signUpAndStartCapture(
  phone: PhoneSession,
  onPhone: Device,
  { account, autoRead }: { account: SyntheticAccount; autoRead: boolean },
): Promise<void> {
  await allowNotificationAccess(phone.adb);
  await signUp(onPhone, account);
  await selectShellSource(phone, onPhone, account);
  await setCaptureOption(onPhone, { name: '새 결제 알림 모으기', checked: true });
  await setCaptureOption(onPhone, { name: '앱을 보고 있을 때 자동으로 읽기', checked: autoRead });
  await saveCaptureSettings(onPhone);
  await expectPermissionLine(onPhone, {
    check: '알림 접근 상태 확인',
    line: '알림 전달 연결: 연결됨',
  });
}

/** Read one captured card with Jev, check it reads to its exact amount, date and issuer, and register it. */
async function registerCapturedCard(onPhone: Device, amountWon: number): Promise<void> {
  const drafts = await openReadResult(onPhone, amountWon);
  expect(drafts.map(draft => ({ amountWon: draft.amountWon, date: draft.date }))).toEqual([
    { amountWon, date },
  ]);
  await expect(
    importDialog(onPhone.page()).locator('.draft').getByLabel('카드사', { exact: true }),
  ).toHaveValue(syntheticIssuer);
  expect(await registerDrafts(onPhone)).toBe('saved');
}

function savedAmountsWon(phone: PhoneSession, account: SyntheticAccount): number[] {
  return savedAmounts(phone.settings.databasePath, account.email)
    .map(transaction => transaction.amountWon)
    .toSorted((left, right) => left - right);
}

test('asks for notification access in the phone settings, then a posted card notification waits in the inbox and registers at its exact amount', async ({
  phone,
  onPhone,
}) => {
  const account = syntheticAccount('알림 수집');
  const amountWon = 12340;
  await signUp(onPhone, account);
  await selectShellSource(phone, onPhone, account);
  const panel = capturePanel(onPhone.page());
  const collectionSummary = panel.getByText('최대 500건 보관해요', { exact: false });
  await expect(collectionSummary).toBeVisible();
  await expect(collectionSummary).not.toContainText('Jev');
  await expect(panel).toContainText(
    '가린 알림 원문을 Speely 서버와 외부 TypeSafe Jev API로 보내며',
  );
  await expect(panel.getByText('앱 알림 접근: 허용 필요', { exact: true })).toBeVisible();

  await setCaptureOption(onPhone, { name: '새 결제 알림 모으기', checked: true });
  await setCaptureOption(onPhone, { name: '앱을 보고 있을 때 자동으로 읽기', checked: true });
  await saveCaptureSettings(onPhone);
  await expectFocusedWindow(phone.adb, 'com.android.settings');
  await returnToApp(phone.adb);
  await allowNotificationAccess(phone.adb);
  await expectPermissionLine(onPhone, {
    check: '알림 접근 상태 확인',
    line: '앱 알림 접근: 허용됨',
  });
  await expectPermissionLine(onPhone, {
    check: '알림 접근 상태 확인',
    line: '알림 전달 연결: 연결됨',
  });

  await postCardNotification(phone.adb, cardNotification(amountWon));
  await expectInbox(onPhone, [amountWon]);
  await registerCapturedCard(onPhone, amountWon);
  await expectInbox(onPhone, []);
  expect(savedAmountsWon(phone, account)).toEqual([amountWon]);
});

test('a notification Android delivers again when the listener reconnects stays one inbox row and one ledger row, before and after it is registered', async ({
  phone,
  onPhone,
}) => {
  test.setTimeout(redeliveryTimeoutMs);
  const account = syntheticAccount('알림 재전달');
  const [firstWon, secondWon, thirdWon] = [12340, 8900, 4500];
  await signUpAndStartCapture(phone, onPhone, { account, autoRead: true });
  await postCardNotification(phone.adb, cardNotification(firstWon));
  await expectInbox(onPhone, [firstWon]);

  // On reconnect Android hands the listener every active notification again; the one posted meanwhile proves it did.
  const redeliverWith = async (posted: CardNotification) => {
    await disallowNotificationAccess(phone.adb);
    await postCardNotification(phone.adb, posted);
    await allowNotificationAccess(phone.adb);
    await expectPermissionLine(onPhone, {
      check: '알림 접근 상태 확인',
      line: '알림 전달 연결: 연결됨',
    });
  };
  await redeliverWith(cardNotification(secondWon));
  await expectInbox(onPhone, [firstWon, secondWon]);
  await quietPeriod();
  await expectInbox(onPhone, [firstWon, secondWon]);

  await registerCapturedCard(onPhone, firstWon);
  await registerCapturedCard(onPhone, secondWon);
  await expectInbox(onPhone, []);
  expect(savedAmountsWon(phone, account)).toEqual([secondWon, firstWon]);

  // Registered notifications are still active in the shade; their receipts keep them from coming back.
  await redeliverWith(cardNotification(thirdWon));
  await expectInbox(onPhone, [thirdWon]);
  await quietPeriod();
  await expectInbox(onPhone, [thirdWon]);
  expect(savedAmountsWon(phone, account)).toEqual([secondWon, firstWon]);
});

test('consent saved under an older disclosure keeps auto-read off until it is saved again under the current one', async ({
  phone,
  onPhone,
}) => {
  const account = syntheticAccount('공개 버전');
  const amountWon = 7700;
  const autoRead = '앱을 보고 있을 때 자동으로 읽기';
  await signUpAndStartCapture(phone, onPhone, { account, autoRead: true });

  await saveConsentUnderOlderDisclosure(phone.adb, olderDisclosure);
  await phone.relaunch();
  const panel = await openCapturePanel(onPhone);
  await expect(
    panel.getByRole('checkbox', { name: '새 결제 알림 모으기', exact: true }),
  ).toBeChecked();
  await expect(panel.getByRole('checkbox', { name: autoRead, exact: true })).not.toBeChecked();

  await postCardNotification(phone.adb, cardNotification(amountWon));
  await expectInbox(onPhone, [amountWon]);
  await quietPeriod();
  const row = inboxRow(onPhone.page(), amountWon);
  await expect(row.getByRole('button', { name: '읽고 확인', exact: true })).toBeVisible();
  await expect(row.getByText(/자동 읽기/)).toHaveCount(0);

  await setCaptureOption(onPhone, { name: autoRead, checked: true });
  await saveCaptureSettings(onPhone);
  await registerCapturedCard(onPhone, amountWon);
  expect(savedAmountsWon(phone, account)).toEqual([amountWon]);
});

test('revoking notification access stops capture', async ({ phone, onPhone }) => {
  const account = syntheticAccount('알림 접근 철회');
  const [capturedWon, revokedWon] = [6600, 3300];
  await signUpAndStartCapture(phone, onPhone, { account, autoRead: false });
  await postCardNotification(phone.adb, cardNotification(capturedWon));
  await expectInbox(onPhone, [capturedWon]);

  await disallowNotificationAccess(phone.adb);
  await expectPermissionLine(onPhone, {
    check: '알림 접근 상태 확인',
    line: '앱 알림 접근: 허용 필요',
  });
  await expect(
    capturePanel(onPhone.page()).getByText(
      '알림 접근 권한이 없어 선택한 앱의 결제 알림을 가져올 수 없어요.',
    ),
  ).toBeVisible();
  await postCardNotification(phone.adb, cardNotification(revokedWon));
  await quietPeriod();
  await expectInbox(onPhone, [capturedWon]);
});

// A non-rooted phone cannot inject an SMS: SMS_RECEIVED is a protected broadcast only the telephony stack sends, and
// the receiver also requires BROADCAST_SMS. So this covers the SMS path up to that boundary: the real permission, the
// saved sender, and Android refusing a forged delivery.
test('SMS capture follows the real RECEIVE_SMS permission, keeps its sender, and Android refuses a forged SMS delivery', async ({
  phone,
  onPhone,
}) => {
  await revokeSmsPermission(phone.adb);
  await phone.relaunch();
  await signUp(onPhone, syntheticAccount('문자 수집'));
  const panel = await openCapturePanel(onPhone);
  await expect(panel.getByText('문자 권한: 허용 필요', { exact: true })).toBeVisible();

  await setCaptureOption(onPhone, { name: '새 결제 알림 모으기', checked: true });
  await panel
    .getByRole('textbox', { name: '카드 문자 발신 번호 (쉼표로 구분)', exact: true })
    .fill(syntheticSender);
  await saveCaptureSettings(onPhone);
  await dismissPermissionDialog(phone.adb);
  const noPermission = panel.getByText('문자 권한이 없어 새 문자를 가져올 수 없어요.');
  await expect(noPermission).toBeVisible();

  await grantSmsPermission(phone.adb);
  await expectPermissionLine(onPhone, { check: '문자 권한 상태 확인', line: '문자 권한: 허용됨' });
  await expect(noPermission).toBeHidden();

  expect(await sendSpoofedSmsBroadcast(phone.adb)).toMatch(
    /Permission Denial: not allowed to send broadcast android\.provider\.Telephony\.SMS_RECEIVED/,
  );
  await expectInbox(onPhone, []);

  await phone.relaunch();
  const reopened = await openCapturePanel(onPhone);
  await expect(
    reopened.getByRole('textbox', { name: '카드 문자 발신 번호 (쉼표로 구분)', exact: true }),
  ).toHaveValue(syntheticSender);
  await expect(
    reopened.getByRole('checkbox', { name: '새 결제 알림 모으기', exact: true }),
  ).toBeChecked();
});

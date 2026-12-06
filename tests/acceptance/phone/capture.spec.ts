import { randomUUID } from 'node:crypto';
import { assertCaptureIdle, speelyPackage } from '../../../scripts/device/android/physical-device';
import { openTab, signIn, signUp } from '../../device/helpers/account-screens';
import {
  allowNotificationAccess,
  backupCaptureFiles,
  captureInbox,
  clearShellNotifications,
  configureCapture,
  disallowNotificationAccess,
  dismissPermissionDialog,
  expectFocusedWindow,
  isNotificationAccessAllowed,
  isSmsAllowed,
  postCardNotification,
  resetSmsPermissionAnswer,
  restoreSmsPermissionAnswer,
  revokeSmsPermission,
  shellPackage,
  smsPermissionAnswer,
  type CardNotification,
} from '../../device/helpers/capture-device';
import {
  expectInbox,
  expectPermissionLine,
  openCapturePanel,
  openReadResult,
  saveCaptureSettings,
  setCaptureOption,
} from '../../device/helpers/capture-screens';
import { registerDrafts } from '../../device/helpers/import-screens';
import type { SystemButton } from '../helpers/system-buttons';
import {
  importDialog,
  seoulToday,
  transactionRow,
  wonText,
} from '../../device/helpers/ledger-screens';
import { savedAmountsWon, signInByApi } from '../helpers/account-api';
import {
  attachPhoneScreen,
  expect,
  test as phoneTest,
  type AcceptancePhone,
} from '../helpers/phone-acceptance-test';

// A card notification captured on the phone, read by the deployment's real Jev and registered at its exact amount.

/** Switching capture off clears the captured messages of whichever account set it up last. */
async function switchCaptureOff(phone: AcceptancePhone): Promise<void> {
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

/** The phone's capture settings, store, notification access and SMS permission come back exactly as they were. */
const test = phoneTest.extend<{ phoneCaptureState: void; syntheticNotifications: void }>({
  phoneCaptureState: [
    async ({ phone }, provideState, testInfo) => {
      const { adb } = phone;
      const inbox = await captureInbox(phone.page());
      // Capturing for a test account clears the store, which would erase the phone's own unread messages.
      if (inbox.pending > 0)
        throw new Error(
          `The installed app holds ${inbox.pending} captured messages; read or clear them before running capture cases`,
        );
      const accessWasAllowed = await isNotificationAccessAllowed(adb);
      const smsAnswerBefore = await smsPermissionAnswer(adb);
      const filesBackup = await backupCaptureFiles(adb);
      await disallowNotificationAccess(adb);
      try {
        await provideState();
      } finally {
        if (testInfo.status !== testInfo.expectedStatus)
          await attachPhoneScreen(phone, testInfo, 'phone-screen-at-failure');
        try {
          await switchCaptureOff(phone);
        } finally {
          await filesBackup.restore();
          if (accessWasAllowed) await allowNotificationAccess(adb);
          else await disallowNotificationAccess(adb);
          // Revoking kills the app, so this comes before the relaunch.
          await restoreSmsPermissionAnswer(adb, smsAnswerBefore);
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

const permissionController = 'permissioncontroller';
// The button that grants the permission asked for: AOSP's (or Google's) id first, then One UI's label, which
// the S24's dialog shows without that id. Exactly '허용', never '허용 안함'.
const permissionAllowButtons: readonly SystemButton[] = [
  {
    by: 'resource-id',
    resourceId: /^com\.(google\.)?android\.permissioncontroller:id\/permission_allow_button$/,
  },
  { by: 'label', packageName: /permissioncontroller$/, text: /^허용$/ },
];
const syntheticSmsSender = '15880000';

// A card issuer the extraction knows: an import cannot register a row without one.
const syntheticIssuer = '삼성카드';

test('[P05] a captured card notification waits in the inbox, Jev reads it to its exact amount, and it registers once, as the server and the browser show', async ({
  phone,
  onPhone,
  onWeb,
  accounts,
  target,
  traces,
}) => {
  const account = accounts.create('폰 알림 수집');
  const amountWon = 12340;
  const date = seoulToday();
  const merchant = '캡처시험가게';
  const notification: CardNotification = {
    tag: `speely-acceptance-${randomUUID()}`,
    title: `${syntheticIssuer} 승인`,
    text: `${wonText(amountWon)} 일시불 ${date} 13:05 ${merchant}`,
  };

  await allowNotificationAccess(phone.adb);
  await signUp(onPhone, account);
  const session = await signInByApi({ origin: target.origin, traces }, account);
  try {
    // The source picker lists launcher apps, which the shell that posts the notification is not.
    await configureCapture(phone.page(), {
      ownerId: session.userId,
      enabled: false,
      autoRead: false,
      packages: [shellPackage],
      senders: [],
    });
    await phone.relaunch();
    await openCapturePanel(onPhone);
    await setCaptureOption(onPhone, { name: '새 결제 알림 모으기', checked: true });
    await setCaptureOption(onPhone, { name: '앱을 보고 있을 때 자동으로 읽기', checked: true });
    await saveCaptureSettings(onPhone);
    await expectPermissionLine(onPhone, {
      check: '알림 접근 상태 확인',
      line: '알림 전달 연결: 연결됨',
    });

    await postCardNotification(phone.adb, notification);
    await expectInbox(onPhone, [amountWon]);
    const drafts = await openReadResult(onPhone, amountWon);
    expect(drafts.map(draft => ({ amountWon: draft.amountWon, date: draft.date }))).toEqual([
      { amountWon, date },
    ]);
    await expect(
      importDialog(onPhone.page()).locator('.draft').getByLabel('카드사', { exact: true }),
    ).toHaveValue(syntheticIssuer);
    expect(await registerDrafts(onPhone)).toBe('saved');
    await expectInbox(onPhone, []);
    expect(await savedAmountsWon(session)).toEqual([amountWon]);
  } finally {
    await session.context.dispose();
  }

  await signIn(onWeb, account);
  await openTab(onWeb, '소비 내역');
  await expect(transactionRow(onWeb.page(), merchant)).toContainText(wonText(amountWon));
});

// Receiving an SMS needs a forged input, an exemption docs/process/environments.md names: this case covers the
// permission around it on the installed app, with Android's real permission dialog.
test("[P17] SMS capture follows the real RECEIVE_SMS permission: the status in settings, the guidance without it, and granted through Android's dialog", async ({
  phone,
  onPhone,
  accounts,
}) => {
  // The phoneCaptureState fixture puts the phone's grant and its user-set/user-fixed flags back.
  await revokeSmsPermission(phone.adb);
  await resetSmsPermissionAnswer(phone.adb);
  await phone.relaunch();
  await signUp(onPhone, accounts.create('폰 문자 권한'));
  const panel = await openCapturePanel(onPhone);
  await expect(panel.getByText('문자 권한: 허용 필요', { exact: true })).toBeVisible();

  await setCaptureOption(onPhone, { name: '새 결제 알림 모으기', checked: true });
  await panel
    .getByRole('textbox', { name: '카드 문자 발신 번호 (쉼표로 구분)', exact: true })
    .fill(syntheticSmsSender);
  await saveCaptureSettings(onPhone);
  await dismissPermissionDialog(phone.adb);
  const noPermission = panel.getByText('문자 권한이 없어 새 문자를 가져올 수 없어요.');
  await expect(noPermission).toBeVisible();

  // Saving again asks again; Back was not a denial, so Android shows its dialog, and Allow grants it.
  await saveCaptureSettings(onPhone);
  await expectFocusedWindow(phone.adb, permissionController);
  await phone.pressSystemButton(permissionAllowButtons);
  await expectFocusedWindow(phone.adb, speelyPackage);
  expect(await isSmsAllowed(phone.adb)).toBe(true);
  await expectPermissionLine(onPhone, {
    check: '문자 권한 상태 확인',
    line: '문자 권한: 허용됨',
  });
  await expect(noPermission).toBeHidden();
});

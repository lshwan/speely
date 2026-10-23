import { randomUUID } from 'node:crypto';
import { assertCaptureIdle } from '../../../scripts/device/android/physical-device';
import { openTab, signIn, signUp } from '../../device/helpers/account-screens';
import {
  allowNotificationAccess,
  backupCaptureFiles,
  captureInbox,
  configureCapture,
  disallowNotificationAccess,
  isNotificationAccessAllowed,
  postCardNotification,
  shellPackage,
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

/** The phone's capture settings, store and notification access come back exactly as they were. */
const test = phoneTest.extend<{ phoneCaptureState: void }>({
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
          await phone.relaunch();
        }
        await assertCaptureIdle(adb.run);
      }
    },
    { auto: true },
  ],
});

// A card issuer the extraction knows: an import cannot register a row without one.
const syntheticIssuer = '삼성카드';

test('[P05] a captured card notification waits in the inbox, Jev reads it to its exact amount, and it registers once, as the server and the browser show', async ({
  phone,
  onPhone,
  onWeb,
  accounts,
  target,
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
  const session = await signInByApi(target.origin, account);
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
    await setCaptureOption(onPhone, { name: '앱을 보고 있을 때 자동으로 읽기', checked: false });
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

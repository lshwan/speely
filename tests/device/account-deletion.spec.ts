import { expect, type Locator } from '@playwright/test';
import {
  authForm,
  ensureSignedOut,
  expectSignInRefused,
  openSettings,
  openTab,
  signIn,
  signUp,
  syntheticAccount,
  type SyntheticAccount,
} from './helpers/account-screens';
import { devicesFor, startingDevices, type Device } from './helpers/devices';
import { recordManually } from './helpers/ledger-screens';
import { expectLedgerViews, expectLedgerViewsOnBoth, recordedRow } from './helpers/ledger-views';
import { test as phoneTest } from './helpers/phone-session';
import {
  createInvite,
  joinLedger,
  joinedLedgerId,
  ownedLedgerId,
  selectLedger,
  webAccountSummary,
} from './helpers/sharing-screens';

// Account deletion: the other open device erases its own copy, and a shared ledger is handed on; each started on either device.

// An open app checks for a deletion made elsewhere every 30 seconds.
const remoteErasureCheckMs = 45000;
const erasureKeyPrefix = 'speely-device-erasure:';
// Outside the app's prefix, so its signed-out check, one saved account per tick, never reaches them.
const setAsidePrefix = 'speely-device-suite-set-aside:';

/** Move every saved erasure key out of the app's sight; earlier runs' accounts would delay this test's turn. */
async function setAsideErasureKeys(device: Device): Promise<void> {
  await device.page().evaluate(
    ({ from, to }) => {
      for (const key of Object.keys(localStorage)) {
        const stored = localStorage.getItem(key);
        if (!key.startsWith(from) || stored === null) continue;
        localStorage.setItem(to + key, stored);
        localStorage.removeItem(key);
      }
    },
    { from: erasureKeyPrefix, to: setAsidePrefix },
  );
}

/** Put back the keys set aside, also those a killed run left aside. */
async function restoreErasureKeys(device: Device): Promise<void> {
  await device.page().evaluate(prefix => {
    for (const key of Object.keys(localStorage)) {
      const stored = localStorage.getItem(key);
      if (!key.startsWith(prefix) || stored === null) continue;
      localStorage.setItem(key.slice(prefix.length), stored);
      localStorage.removeItem(key);
    }
  }, setAsidePrefix);
}

const test = phoneTest.extend<{ phoneErasureKeys: void }>({
  phoneErasureKeys: [
    async ({ onPhone }, provideKeys) => {
      // Signed in, the app would save a fresh key for that account as soon as its own was set aside.
      await ensureSignedOut(onPhone);
      await restoreErasureKeys(onPhone);
      await setAsideErasureKeys(onPhone);
      await provideKeys();
      await restoreErasureKeys(onPhone);
    },
    { auto: true },
  ],
});

function deletionPanel(device: Device): Locator {
  return device.page().getByRole('region', { name: '계정 탈퇴', exact: true });
}

/** Open the deletion form in settings and return its impact summary. */
async function previewDeletion(device: Device): Promise<Locator> {
  await openSettings(device);
  const panel = deletionPanel(device);
  await device.press(panel.getByRole('button', { name: '탈퇴 전 삭제 내용 확인', exact: true }));
  return panel;
}

async function confirmDeletion(device: Device, account: SyntheticAccount): Promise<void> {
  const panel = deletionPanel(device);
  await panel.getByLabel('탈퇴 확인 비밀번호', { exact: true }).fill(account.password);
  await device.press(
    panel.getByRole('checkbox', {
      name: '내 거래 삭제와 공유 합계 변경을 확인했습니다.',
      exact: true,
    }),
  );
  await device.press(panel.getByRole('button', { name: '계정과 데이터 삭제', exact: true }));
}

/** Whether anything the app keeps in the device's storage still names this account. */
async function storageMentions(device: Device, userId: string): Promise<boolean> {
  return device
    .page()
    .evaluate(
      id =>
        Object.keys(localStorage).some(
          key => key.includes(id) || (localStorage.getItem(key) ?? '').includes(id),
        ),
      userId,
    );
}

for (const startedOn of startingDevices) {
  test(`a deletion made on one device reaches the other open device, which erases its own copy and signs out (deleted on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const { actor: deletingDevice, observer: openDevice } = devicesFor(startedOn, {
      onPhone,
      onWeb,
    });
    const account = syntheticAccount('다른 기기에서 탈퇴');
    await signUp(openDevice, account);
    const bakery = {
      merchant: '탈퇴 전 빵집',
      issuer: '시험카드',
      amountWon: 5200,
      category: '식비',
    };
    await recordManually(openDevice, bakery);
    await signIn(deletingDevice, account);
    await expectLedgerViews(deletingDevice, {
      state: { rows: [recordedRow(account.name, bakery)] },
      viewer: account.name,
    });
    const { user } = await webAccountSummary(onWeb);
    expect(await storageMentions(openDevice, user.id)).toBe(true);

    const panel = await previewDeletion(deletingDevice);
    await expect(panel).toContainText('내 거래 1건(공유 0건), 개인 대시보드 0개를 삭제합니다.');
    await confirmDeletion(deletingDevice, account);
    await expect(authForm(deletingDevice.page())).toBeVisible();

    await expect(authForm(openDevice.page())).toBeVisible({ timeout: remoteErasureCheckMs });
    // A refused request can show the form before the signed-out deletion check erases the device.
    await expect
      .poll(() => storageMentions(openDevice, user.id), { timeout: remoteErasureCheckMs })
      .toBe(false);
    await expectSignInRefused(openDevice, account);
  });

  test(`deleting an account hands its shared ledger to the partner, whose views lose only the leaver's records (deleted on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const { actor: leavingDevice, observer: partnerDevice } = devicesFor(startedOn, {
      onPhone,
      onWeb,
    });
    const owner = syntheticAccount('떠나는 주인');
    const partner = syntheticAccount('남는 짝꿍');
    await signUp(leavingDevice, owner);
    const market = {
      merchant: '떠나는 주인 마트',
      issuer: '주인카드',
      amountWon: 10000,
      category: '장보기',
    };
    await recordManually(leavingDevice, market);
    const token = await createInvite(leavingDevice);

    await signUp(partnerDevice, partner);
    await joinLedger(partnerDevice, token);
    const sharedId =
      leavingDevice === onWeb ? await ownedLedgerId(onWeb) : await joinedLedgerId(onWeb);
    await selectLedger(partnerDevice, sharedId);
    const pharmacy = {
      merchant: '남는 짝꿍 약국',
      issuer: '짝꿍카드',
      amountWon: 3000,
      category: '의료',
    };
    await recordManually(partnerDevice, pharmacy);
    const remaining = recordedRow(partner.name, pharmacy);
    await expectLedgerViewsOnBoth(
      { actor: partnerDevice, observer: leavingDevice },
      {
        state: { rows: [recordedRow(owner.name, market), remaining] },
        viewer: partner.name,
        observerViewer: owner.name,
      },
    );

    const panel = await previewDeletion(leavingDevice);
    await expect(panel).toContainText('내 거래 1건(공유 1건), 개인 대시보드 0개를 삭제합니다.');
    await panel.getByRole('combobox').selectOption({ label: partner.name });
    await confirmDeletion(leavingDevice, owner);
    await expect(authForm(leavingDevice.page())).toBeVisible();
    await expectSignInRefused(leavingDevice, owner);

    await partnerDevice.restart();
    if (partnerDevice === onWeb) {
      const summary = await webAccountSummary(onWeb);
      expect(summary.groups.find(group => group.id === sharedId)?.ownerId).toBe(summary.user.id);
    }
    await selectLedger(partnerDevice, sharedId);
    await expectLedgerViews(partnerDevice, { state: { rows: [remaining] }, viewer: partner.name });
    await openTab(partnerDevice, '함께 쓰기');
    await expect(partnerDevice.page().locator('.member-row')).toHaveCount(1);
  });
}

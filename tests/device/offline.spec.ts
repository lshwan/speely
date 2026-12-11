import { expect } from '@playwright/test';
import { openTab, signIn, signUp, syntheticAccount } from './helpers/account-screens';
import { deviceServerPort, offlineRelayPort } from './helpers/device-settings';
import { devicesFor, startingDevices, type Device } from './helpers/devices';
import {
  dismissNotice,
  fillManualRecord,
  importDialog,
  openImport,
  recordManually,
} from './helpers/ledger-screens';
import { expectLedgerViews, expectLedgerViewsOnBoth, recordedRow } from './helpers/ledger-views';
import { startOfflineRelay } from './helpers/offline-relay';
import { redirectPhoneApi, test as deviceTest } from './helpers/phone-session';

// One device loses the server while the other stays connected. The phone reaches the server through a relay the
// test cuts (re-pointing adb reverse alone is not enough: the app's keep-alive connections outlive it); the web
// device's API requests are aborted in the browser.

/** What the app adds to a write's failure when the server may still have applied it. */
const unknownSaveResultNotice = '저장 요청이 처리됐는지는 아직 확인할 수 없어요.';

/** Well past the phone's native 15 s connect timeout, so a slow transport failure still counts. */
const unknownSaveResultTimeoutMs = 45000;

type Connection = {
  /** Run the work with the device cut off from the server, then let it reach the server again. */
  whileOffline: (device: Device, work: () => Promise<void>) => Promise<void>;
};

const test = deviceTest.extend<{ connection: Connection }>({
  connection: async ({ phone }, provideConnection) => {
    const relay = await startOfflineRelay({ port: offlineRelayPort, serverPort: deviceServerPort });
    try {
      const redirect = await redirectPhoneApi(phone, offlineRelayPort);
      try {
        await phone.relaunch();
        await provideConnection({
          whileOffline: async (device, work) => {
            const apiRequests = '**/api/**';
            if (device.name === 'phone') relay.disconnect();
            else
              await device
                .page()
                .context()
                .route(apiRequests, route => route.abort('internetdisconnected'));
            try {
              await work();
            } finally {
              if (device.name === 'phone') relay.reconnect();
              else await device.page().context().unroute(apiRequests);
            }
          },
        });
      } finally {
        await redirect.restore();
        await phone.relaunch();
      }
    } finally {
      await relay.close();
    }
  },
});

/** Whether the sealed offline-start record is written; the built app's modules cannot be imported, so this reads IndexedDB. */
async function hasRememberedSession(device: Device): Promise<boolean> {
  return device.page().evaluate(async () => {
    const databases = await indexedDB.databases();
    // Opening a database that does not exist yet would create it empty and break the app's own upgrade.
    if (!databases.some(database => database.name === 'speely-offline-start')) return false;

    return new Promise<boolean>(resolve => {
      const opening = indexedDB.open('speely-offline-start');
      opening.onerror = () => resolve(false);
      opening.onsuccess = () => {
        const database = opening.result;
        if (!database.objectStoreNames.contains('sessions')) {
          database.close();
          return resolve(false);
        }
        const counting = database.transaction('sessions').objectStore('sessions').count();
        counting.onerror = () => resolve(false);
        counting.onsuccess = () => {
          database.close();
          resolve(counting.result > 0);
        };
      };
    });
  });
}

for (const startedOn of startingDevices) {
  test(`keeps a record saved offline and sends it exactly once on reconnect, alongside what the other device recorded meanwhile (offline on the ${startedOn})`, async ({
    onPhone,
    onWeb,
    connection,
  }) => {
    const { actor: offlineDevice, observer: onlineDevice } = devicesFor(startedOn, {
      onPhone,
      onWeb,
    });
    const account = syntheticAccount('오프라인 기록');
    await signUp(offlineDevice, account);
    await signIn(onlineDevice, account);
    const snack = {
      merchant: '오프라인 분식',
      issuer: '오프라인카드',
      amountWon: 7300,
      category: '식비',
    };
    const bookstore = {
      merchant: '그동안 온라인 서점',
      issuer: '온라인카드',
      amountWon: 12000,
      category: '문화',
    };

    await connection.whileOffline(offlineDevice, async () => {
      const dialog = await openImport(offlineDevice);
      await fillManualRecord(offlineDevice, snack);
      await offlineDevice.press(dialog.getByRole('button', { name: '기록 저장', exact: true }));
      await expect(dialog.getByRole('region', { name: '보관된 등록 요청' })).toContainText(
        '오프라인 분식 · 7,300원',
      );
      await recordManually(onlineDevice, bookstore);
      // Nothing reached the server yet: the connected device has only its own record.
      await expectLedgerViews(onlineDevice, {
        state: { rows: [recordedRow(account.name, bookstore)] },
        viewer: account.name,
      });
    });

    await offlineDevice.restart();
    const dialog = await openImport(offlineDevice);
    await offlineDevice.press(
      dialog.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }),
    );
    await expect(dialog).toBeHidden({ timeout: 30000 });
    const rows = [recordedRow(account.name, snack), recordedRow(account.name, bookstore)];
    await expectLedgerViewsOnBoth(
      { actor: offlineDevice, observer: onlineDevice },
      { state: { rows }, viewer: account.name },
    );

    // The resend used the stored request id, so another start finds nothing left to send and nothing doubles.
    await offlineDevice.restart();
    const reopened = await openImport(offlineDevice);
    await expect(reopened.getByRole('region', { name: '보관된 등록 요청' })).toHaveCount(0);
    await offlineDevice.press(reopened.getByRole('button', { name: '가져오기 닫기', exact: true }));
    await expectLedgerViewsOnBoth(
      { actor: offlineDevice, observer: onlineDevice },
      { state: { rows }, viewer: account.name },
    );
  });

  test(`starts without the server, says it cannot check the sign-in, and opens the ledger once the connection is back (offline on the ${startedOn})`, async ({
    onPhone,
    onWeb,
    connection,
  }) => {
    const { actor: offlineDevice, observer: otherDevice } = devicesFor(startedOn, {
      onPhone,
      onWeb,
    });
    const account = syntheticAccount('오프라인 시작');
    await signUp(offlineDevice, account);
    const store = {
      merchant: '연결 확인 편의점',
      issuer: '시험카드',
      amountWon: 2500,
      category: '쇼핑',
    };
    await recordManually(offlineDevice, store);

    await connection.whileOffline(offlineDevice, async () => {
      await offlineDevice.restart();
      await expect(offlineDevice.page().getByRole('alert')).toHaveText(
        '서버에 연결하지 못해 로그인 상태를 확인할 수 없어요.',
      );
      await expect(offlineDevice.page().locator('body')).not.toContainText(store.merchant);
    });

    await offlineDevice.press(
      offlineDevice.page().getByRole('button', { name: '연결 다시 시도', exact: true }),
    );
    await signIn(otherDevice, account);
    await expectLedgerViewsOnBoth(
      { actor: offlineDevice, observer: otherDevice },
      { state: { rows: [recordedRow(account.name, store)] }, viewer: account.name },
    );
  });

  test(`a cold start without the server records into the last ledger and sends it once after the sign-in is confirmed (offline on the ${startedOn})`, async ({
    onPhone,
    onWeb,
    connection,
  }) => {
    const { actor: offlineDevice, observer: otherDevice } = devicesFor(startedOn, {
      onPhone,
      onWeb,
    });
    const account = syntheticAccount('오프라인 첫 시작');
    await signUp(offlineDevice, account);
    await expect.poll(() => hasRememberedSession(offlineDevice)).toBe(true);
    const lunch = {
      merchant: '콜드 스타트 국수',
      issuer: '시험카드',
      amountWon: 8100,
      category: '식비',
    };

    await connection.whileOffline(offlineDevice, async () => {
      await offlineDevice.restart();
      const page = offlineDevice.page();
      await expect(page.getByRole('alert')).toHaveText(
        '서버에 연결하지 못해 로그인 상태를 확인할 수 없어요.',
      );
      await offlineDevice.press(
        page.getByRole('button', { name: '오프라인으로 소비 기록', exact: true }),
      );
      const dialog = importDialog(page);
      await fillManualRecord(offlineDevice, lunch);
      await offlineDevice.press(dialog.getByRole('button', { name: '기록 저장', exact: true }));
      await expect(dialog.getByRole('region', { name: '보관된 등록 요청' })).toContainText(
        '콜드 스타트 국수 · 8,100원',
      );
      await expect(
        dialog.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }),
      ).toHaveCount(0);
    });

    const page = offlineDevice.page();
    await offlineDevice.press(page.getByRole('button', { name: '가져오기 닫기', exact: true }));
    await offlineDevice.press(page.getByRole('button', { name: '연결 다시 시도', exact: true }));
    await expect(
      page.getByRole('status').filter({ hasText: '소비를 장부에 기록했어요.' }),
    ).toBeVisible({
      timeout: 30000,
    });
    await expect(importDialog(page)).toBeHidden();
    await signIn(otherDevice, account);
    const rows = [recordedRow(account.name, lunch)];
    await expectLedgerViewsOnBoth(
      { actor: offlineDevice, observer: otherDevice },
      { state: { rows }, viewer: account.name },
    );

    // Another start finds nothing left to send, and nothing doubles.
    await offlineDevice.restart();
    const reopened = await openImport(offlineDevice);
    await expect(reopened.getByRole('region', { name: '보관된 등록 요청' })).toHaveCount(0);
    await offlineDevice.press(reopened.getByRole('button', { name: '가져오기 닫기', exact: true }));
    await expectLedgerViewsOnBoth(
      { actor: offlineDevice, observer: otherDevice },
      { state: { rows }, viewer: account.name },
    );
  });

  test(`keeps a diary design saved offline and confirms it with the server on reconnect, and the other device shows it (offline on the ${startedOn})`, async ({
    onPhone,
    onWeb,
    connection,
  }) => {
    const { actor: offlineDevice, observer: otherDevice } = devicesFor(startedOn, {
      onPhone,
      onWeb,
    });
    const account = syntheticAccount('오프라인 디자인');
    await signUp(offlineDevice, account);
    const page = offlineDevice.page();
    await openTab(offlineDevice, '나의 다이어리');
    await dismissNotice(offlineDevice);
    await offlineDevice.press(page.getByRole('button', { name: '다이어리 꾸미기', exact: true }));
    await page.getByRole('radio', { name: '초록의 여유', exact: true }).check();

    const recovery = () =>
      offlineDevice.page().getByRole('region', { name: '디자인 저장 요청 복구' });
    await connection.whileOffline(offlineDevice, async () => {
      await offlineDevice.press(page.getByRole('button', { name: /^(변경 저장|저장하기)$/ }));
      await expect(recovery()).toContainText('저장할 디자인: 우리의 소비 다이어리');
      // The request is stored before it is sent; reconnecting before it fails lets it land and leaves nothing to recover.
      await expect(
        page.getByRole('alert').filter({ hasText: unknownSaveResultNotice }),
      ).toBeVisible({ timeout: unknownSaveResultTimeoutMs });
    });

    await offlineDevice.restart();
    await openTab(offlineDevice, '나의 다이어리');
    await offlineDevice.press(
      recovery().getByRole('button', { name: '저장 요청 이어서 확인', exact: true }),
    );
    await offlineDevice.press(
      recovery().getByRole('button', { name: '보관한 저장 요청 확인', exact: true }),
    );
    await expect(
      offlineDevice.page().getByRole('status').filter({ hasText: '다이어리를 저장했어요.' }),
    ).toBeVisible();
    await expect(recovery()).toHaveCount(0);

    await signIn(otherDevice, account);
    await expect(otherDevice.page().locator('.app')).toHaveClass(/theme-sage/);
    await expectLedgerViews(otherDevice, { state: { rows: [] }, viewer: account.name });
  });
}

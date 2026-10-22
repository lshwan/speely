import { execFile } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { expect, type Page } from '@playwright/test';
import { authForm, signIn, signUp, syntheticAccount } from './helpers/account-screens';
import { deviceRunFilePath, isolatedServerPort } from './helpers/device-settings';
import { devicesFor, startingDevices } from './helpers/devices';
import { recordManually } from './helpers/ledger-screens';
import { expectLedgerViews, expectLedgerViewsOnBoth, recordedRow } from './helpers/ledger-views';
import { redirectPhoneApi, test, type PhoneSession } from './helpers/phone-session';
import { startTestServer } from './helpers/test-server';

// The operator's encrypted backup of the ledger, restored onto a fresh server both devices then sign in to.

const runFile = promisify(execFile);

async function runBackupScript({
  operation,
  source,
  destination,
  keyHex,
}: {
  operation: 'create' | 'restore';
  source: string;
  destination: string;
  keyHex: string;
}): Promise<void> {
  // The key reaches the script through its environment only; its output carries no key material.
  await runFile(
    process.execPath,
    ['--import', 'tsx', 'scripts/operations/backup.ts', operation, source, destination],
    { env: { ...process.env, SPEELY_BACKUP_KEY: keyHex } },
  );
}

const webApiRequests = '**/api/**';

/** Remove a backup or restored ledger with SQLite's side files, so the next run of the flow can write it again. */
async function removeRunFiles(paths: ReadonlyArray<string>): Promise<void> {
  for (const path of paths) {
    for (const suffix of ['', '-wal', '-shm']) await rm(`${path}${suffix}`, { force: true });
  }
}

/** Send the web device's API requests to another server; cookies are per host, so both servers see the same jar. */
async function routeWebApi(web: Page, port: number): Promise<void> {
  await web.context().route(webApiRequests, async route => {
    const target = new URL(route.request().url());
    target.port = String(port);
    await route.fulfill({ response: await route.fetch({ url: target.toString() }) });
  });
}

/** Point both devices at a server on the restored ledger for the work, then back at the suite server. */
async function onRestoredServer(
  { phone, web }: { phone: PhoneSession; web: Page },
  databasePath: string,
  work: () => Promise<void>,
): Promise<void> {
  const server = await startTestServer({
    port: isolatedServerPort,
    databasePath,
    logPath: deviceRunFilePath(phone.settings.databasePath, 'isolatedServerLog'),
  });
  try {
    const redirect = await redirectPhoneApi(phone, isolatedServerPort);
    try {
      await routeWebApi(web, isolatedServerPort);
      await phone.relaunch();
      await web.reload();
      await work();
    } finally {
      await redirect.restore();
      await web.context().unroute(webApiRequests);
      await phone.relaunch();
      await web.reload();
    }
  } finally {
    await server.stop();
  }
}

for (const startedOn of startingDevices) {
  test(`an encrypted backup restores the ledger as it was on both devices: sessions end, the records and exact totals return, later records do not (recorded on the ${startedOn})`, async ({
    onPhone,
    onWeb,
    phone,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const { actor, observer } = devices;
    const account = syntheticAccount('백업 복원');
    await signUp(actor, account);
    await signIn(observer, account);
    const backedUp = [
      { merchant: '백업 전 서점', issuer: '백업카드', amountWon: 23000, category: '문화' },
      { merchant: '백업 전 국수', issuer: '백업카드', amountWon: 8500, category: '식비' },
    ];
    for (const record of backedUp) await recordManually(actor, record);
    const restoredRows = backedUp.map(record => recordedRow(account.name, record));

    const keyHex = randomBytes(32).toString('hex');
    const backupPath = deviceRunFilePath(phone.settings.databasePath, 'backup');
    const restoredPath = deviceRunFilePath(phone.settings.databasePath, 'restored');
    // The flow runs once per starting device on the same run ledger; the backup script refuses to overwrite.
    await removeRunFiles([backupPath, restoredPath]);
    await runBackupScript({
      operation: 'create',
      source: phone.settings.databasePath,
      destination: backupPath,
      keyHex,
    });
    const taxi = {
      merchant: '백업 후 택시',
      issuer: '백업카드',
      amountWon: 14000,
      category: '교통',
    };
    await recordManually(actor, taxi);
    const liveRows = [...restoredRows, recordedRow(account.name, taxi)];
    await expectLedgerViewsOnBoth(devices, { state: { rows: liveRows }, viewer: account.name });
    await runBackupScript({
      operation: 'restore',
      source: backupPath,
      destination: restoredPath,
      keyHex,
    });

    await onRestoredServer({ phone, web: onWeb.page() }, restoredPath, async () => {
      for (const device of [actor, observer]) {
        await expect(authForm(device.page())).toBeVisible();
        await signIn(device, account);
        await expectLedgerViews(device, { state: { rows: restoredRows }, viewer: account.name });
      }
    });

    // Back on the suite server, both devices hold the restored server's session, which this server never issued.
    for (const device of [actor, observer]) {
      await signIn(device, account);
      await expectLedgerViews(device, { state: { rows: liveRows }, viewer: account.name });
    }
  });
}

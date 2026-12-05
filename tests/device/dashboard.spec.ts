import { expect } from '@playwright/test';
import { openTab, sharedAccount } from './helpers/account-screens';
import { devicesFor, startingDevices, type Device } from './helpers/devices';
import { addBudget } from './helpers/diary-screens';
import { importTableByHand } from './helpers/import-screens';
import { recordManually, seoulToday } from './helpers/ledger-screens';
import {
  expectLedgerViews,
  expectLedgerViewsOnBoth,
  importedRow,
  recordedRow,
} from './helpers/ledger-views';
import { test } from './helpers/phone-session';

// What depends on a ledger change: the diary widgets, 소비 내역 and 분류 확인, on the device that made it and the other.

const today = seoulToday();

async function chooseInReview(
  device: Device,
  { merchant, category }: { merchant: string; category: string },
): Promise<void> {
  await openTab(device, '분류 확인');
  await device
    .page()
    .getByRole('combobox', { name: `${merchant} 분류`, exact: true })
    .selectOption(category);
}

async function confirmInReview(device: Device, merchant: string): Promise<void> {
  await openTab(device, '분류 확인');
  await device.press(device.page().getByRole('button', { name: `${merchant} 확인`, exact: true }));
  await expect(
    device.page().getByRole('status').filter({ hasText: '분류를 확인했어요.' }),
  ).toBeVisible();
}

/** The last day of the month before this Seoul month. */
function lastDayOfPreviousMonth(): string {
  const [year, month] = today.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10);
}

for (const startedOn of startingDevices) {
  test(`rows waiting for review already count in the total, the bars and the receipt, and are marked pending (started on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const account = await sharedAccount(devices, '검토 전 합계', 'never-agreed');
    const imported = [
      { merchant: '검토 전 분식', amountWon: 6500, date: today },
      { merchant: '검토 전 문구', amountWon: 3200, date: today },
    ];
    await importTableByHand(devices.actor, { rows: imported, issuer: '검토 카드' });
    const waiting = imported.map(row => importedRow(account.name, row));
    await expectLedgerViewsOnBoth(devices, { state: { rows: waiting }, viewer: account.name });

    await openTab(devices.actor, '분류 확인');
    await devices.actor.press(
      devices.actor.page().getByRole('button', { name: '제안대로 모두 확인', exact: true }),
    );
    await expect(
      devices.actor.page().getByRole('status').filter({ hasText: '분류를 모두 확인했어요.' }),
    ).toBeVisible();
    await expectLedgerViewsOnBoth(devices, {
      state: { rows: waiting.map(row => ({ ...row, status: 'confirmed' })) },
      viewer: account.name,
    });
  });

  test(`confirming a row in its right category moves its amount from 기타 to that bar (started on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const account = await sharedAccount(devices, '막대 이동', 'never-agreed');
    const cafe = {
      merchant: '막대 단골 카페',
      issuer: '막대카드',
      amountWon: 5000,
      category: '카페',
    };
    await recordManually(devices.actor, cafe);
    const latte = { merchant: '막대 새 카페', amountWon: 7000 };
    await importTableByHand(devices.actor, {
      rows: [{ ...latte, date: today }],
      issuer: '막대카드',
    });
    await expectLedgerViewsOnBoth(devices, {
      state: { rows: [recordedRow(account.name, cafe), importedRow(account.name, latte)] },
      viewer: account.name,
    });

    await chooseInReview(devices.actor, { merchant: latte.merchant, category: '카페' });
    await confirmInReview(devices.actor, latte.merchant);
    await expectLedgerViewsOnBoth(devices, {
      state: {
        rows: [
          recordedRow(account.name, cafe),
          { ...importedRow(account.name, latte), category: '카페', status: 'confirmed' },
        ],
      },
      viewer: account.name,
    });
  });

  test(`changing a category in review shrinks one bar and grows another by exactly that amount (started on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const account = await sharedAccount(devices, '막대 증감', 'never-agreed');
    const movie = {
      merchant: '증감 영화관',
      issuer: '증감카드',
      amountWon: 10000,
      category: '문화',
    };
    await recordManually(devices.actor, movie);
    const moving = { merchant: '증감 공연장', amountWon: 15000 };
    const staying = { merchant: '증감 잡화점', amountWon: 3000 };
    await importTableByHand(devices.actor, {
      rows: [
        { ...moving, date: today },
        { ...staying, date: today },
      ],
      issuer: '증감카드',
    });
    const before = [
      recordedRow(account.name, movie),
      importedRow(account.name, moving),
      importedRow(account.name, staying),
    ];
    await expectLedgerViewsOnBoth(devices, { state: { rows: before }, viewer: account.name });

    // An unsaved choice in review is the actor's screen only; the server and the other device still have 기타.
    await chooseInReview(devices.actor, { merchant: moving.merchant, category: '문화' });
    const chosen = [
      recordedRow(account.name, movie),
      { ...importedRow(account.name, moving), category: '문화' },
      importedRow(account.name, staying),
    ];
    await expectLedgerViews(devices.actor, { state: { rows: chosen }, viewer: account.name });
    await devices.observer.restart();
    await expectLedgerViews(devices.observer, { state: { rows: before }, viewer: account.name });

    await confirmInReview(devices.actor, moving.merchant);
    const confirmed = [
      recordedRow(account.name, movie),
      { ...importedRow(account.name, moving), category: '문화', status: 'confirmed' as const },
      importedRow(account.name, staying),
    ];
    await expectLedgerViewsOnBoth(devices, { state: { rows: confirmed }, viewer: account.name });
  });

  test(`a linked refund nets out of the total, its category bar, the receipt and the budget (started on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const account = await sharedAccount(devices, '환불 상계');
    const budgetWon = 100000;
    await addBudget(devices.actor, budgetWon);
    const coat = {
      merchant: '환불 외투 가게',
      issuer: '환불카드',
      amountWon: 30000,
      category: '쇼핑',
    };
    await recordManually(devices.actor, coat);
    await expectLedgerViewsOnBoth(devices, {
      state: { rows: [recordedRow(account.name, coat)], budgetWon },
      viewer: account.name,
    });

    const refund = {
      merchant: '환불 외투 가게 환불',
      issuer: '환불카드',
      amountWon: 10000,
      refundOfMerchant: coat.merchant,
    };
    await recordManually(devices.actor, refund);
    const rows = [
      recordedRow(account.name, coat),
      { ...recordedRow(account.name, { ...refund, category: '쇼핑' }), refund: true as const },
    ];
    await expectLedgerViewsOnBoth(devices, { state: { rows, budgetWon }, viewer: account.name });
  });

  test(`this month's widgets count only this Seoul month while 소비 내역 keeps last month (started on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const account = await sharedAccount(devices, '월 경계');
    const records = [
      {
        merchant: '월 경계 지난달 말일',
        issuer: '경계카드',
        amountWon: 40000,
        date: lastDayOfPreviousMonth(),
        category: '식비',
      },
      {
        merchant: '월 경계 이번 달 첫날',
        issuer: '경계카드',
        amountWon: 2100,
        date: `${today.slice(0, 7)}-01`,
        category: '식비',
      },
      {
        merchant: '월 경계 오늘',
        issuer: '경계카드',
        amountWon: 900,
        date: today,
        category: '카페',
      },
    ];
    for (const record of records) await recordManually(devices.actor, record);
    await expectLedgerViewsOnBoth(devices, {
      state: { rows: records.map(record => recordedRow(account.name, record)) },
      viewer: account.name,
    });
  });
}

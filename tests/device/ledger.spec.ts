import { expect } from '@playwright/test';
import { openTab, sharedAccount } from './helpers/account-screens';
import { devicesFor, startingDevices, type Device } from './helpers/devices';
import {
  fillManualRecord,
  importDialog,
  openImport,
  recordManually,
  transactionRow,
} from './helpers/ledger-screens';
import {
  expectLedgerViews,
  expectLedgerViewsOnBoth,
  recordedRow,
  type LedgerRow,
} from './helpers/ledger-views';
import { test } from './helpers/phone-session';
import { savedAmounts } from './helpers/test-ledger';

// Manual records, linked refunds, duplicate review, encrypted drafts, and editing who paid, each started on either device.

async function editPeople(
  device: Device,
  {
    merchant,
    field,
    person,
  }: { merchant: string; field: '카드 소유자' | '실제 소비자'; person: string },
): Promise<void> {
  const page = device.page();
  await openTab(device, '소비 내역');
  const row = transactionRow(page, merchant);
  const select = row.getByRole('combobox', { name: `${merchant} ${field}`, exact: true });
  if (!(await select.isVisible()))
    await device.press(row.getByLabel(`${merchant} 사람 정보 수정`, { exact: true }));
  await select.selectOption({ label: person });
  await device.press(row.getByRole('button', { name: '사람 정보 저장', exact: true }));
}

for (const startedOn of startingDevices) {
  test(`records purchases and a linked refund with exact won totals, refuses an over-refund, and both devices agree (started on the ${startedOn})`, async ({
    onPhone,
    onWeb,
    phone,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const { actor } = devices;
    const account = await sharedAccount(devices, '수동 기록');
    const cafe = {
      merchant: '수동 기록 카페',
      issuer: '시험카드',
      amountWon: 12300,
      category: '카페',
    };
    const snack = {
      merchant: '수동 기록 분식',
      issuer: '시험카드',
      amountWon: 4500,
      category: '식비',
    };
    await recordManually(actor, cafe);
    const rows: LedgerRow[] = [recordedRow(account.name, cafe)];
    await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });

    await recordManually(actor, snack);
    rows.push(recordedRow(account.name, snack));
    await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });

    const refund = {
      merchant: '수동 기록 카페 환불',
      issuer: '시험카드',
      amountWon: 2300,
      refundOfMerchant: cafe.merchant,
    };
    await recordManually(actor, refund);
    rows.push({
      ...recordedRow(account.name, { ...refund, category: cafe.category }),
      refund: true,
    });
    await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });

    // The original has 10,000원 left to refund; one more won is refused and nothing is saved.
    const dialog = await openImport(actor);
    await fillManualRecord(actor, {
      merchant: '수동 기록 초과 환불',
      issuer: '시험카드',
      amountWon: 10001,
      refundOfMerchant: cafe.merchant,
    });
    await expect(
      dialog.getByRole('combobox', { name: '원 결제 연결', exact: true }).locator('option:checked'),
    ).toContainText('남은 10,000원');
    await actor.press(dialog.getByRole('button', { name: '기록 저장', exact: true }));
    await expect(dialog.getByRole('alert')).toHaveText('환불액이 원 결제액을 초과합니다.');
    await actor.press(dialog.getByRole('button', { name: '가져오기 닫기', exact: true }));
    await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });
    expect(
      savedAmounts(phone.settings.databasePath, account.email).toSorted(
        (left, right) => left.amountWon - right.amountWon,
      ),
    ).toEqual([
      { kind: 'refund', amountWon: 2300 },
      { kind: 'purchase', amountWon: 4500 },
      { kind: 'purchase', amountWon: 12300 },
    ]);
  });

  test(`asks whether a same-day same-amount record is the same payment, and links or keeps it as told (started on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const { actor } = devices;
    const account = await sharedAccount(devices, '중복 확인');
    const original = {
      merchant: '중복 확인 김밥',
      issuer: '시험카드',
      amountWon: 6000,
      category: '식비',
    };
    await recordManually(actor, original);
    const rows: LedgerRow[] = [recordedRow(account.name, original)];

    for (const { merchant, choice } of [
      { merchant: '중복 확인 김밥집', choice: 'same' },
      { merchant: '중복 확인 김밥 두 줄', choice: 'separate' },
    ] as const) {
      const dialog = await openImport(actor);
      await fillManualRecord(actor, {
        merchant,
        issuer: '다른카드',
        amountWon: 6000,
        category: '식비',
      });
      await actor.press(dialog.getByRole('button', { name: '기록 저장', exact: true }));
      await expect(
        dialog.getByRole('heading', { name: '같은 결제인지 확인하세요', exact: true }),
      ).toBeVisible();

      const resolution = dialog.getByRole('combobox', { name: '중복 처리', exact: true });
      if (choice === 'same') {
        const sameValue = await resolution
          .locator('option')
          .filter({ hasText: `같은 거래: ${original.merchant} · ` })
          .getAttribute('value');
        if (!sameValue) throw new Error('the duplicate review offers no existing record');
        await resolution.selectOption(sameValue);
      } else {
        await resolution.selectOption('separate');
        rows.push(recordedRow(account.name, { merchant, amountWon: 6000, category: '식비' }));
      }
      await actor.press(dialog.getByRole('button', { name: '중복 확인 후 저장', exact: true }));
      await expect(dialog).toBeHidden();
      await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });
    }
  });

  test(`keeps an encrypted manual draft across a restart and saves it once (started on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const { actor } = devices;
    const account = await sharedAccount(devices, '수동 초안');
    const stew = {
      merchant: '수동 초안 김치찌개',
      issuer: '시험카드',
      amountWon: 8800,
      category: '식비',
    };
    const dialog = await openImport(actor);
    await fillManualRecord(actor, stew);
    await actor.press(dialog.getByRole('button', { name: '작성 중인 기록 보관', exact: true }));
    await expect(dialog.getByRole('status')).toHaveText(
      '이 기기에 초안을 보관했어요. 7일 안에 같은 계정으로 이어 쓸 수 있어요.',
    );
    await actor.press(dialog.getByRole('button', { name: '가져오기 닫기', exact: true }));
    // A draft stays on the device that kept it; nothing reaches the ledger.
    await expectLedgerViewsOnBoth(devices, { state: { rows: [] }, viewer: account.name });

    await actor.restart();
    const resumed = await openImport(actor);
    await actor.press(resumed.getByRole('button', { name: '직접 기록', exact: true }));
    const draft = resumed.getByRole('region', { name: '보관한 수동 초안' });
    await expect(draft).toContainText(`${stew.merchant} · 8800`);
    await actor.press(draft.getByRole('button', { name: '보관한 초안 이어 쓰기', exact: true }));
    await expect(resumed.getByLabel('금액', { exact: true })).toHaveValue('8,800');
    await actor.press(resumed.getByRole('button', { name: '기록 저장', exact: true }));
    await expect(resumed).toBeHidden();
    await expectLedgerViewsOnBoth(devices, {
      state: { rows: [recordedRow(account.name, stew)] },
      viewer: account.name,
    });

    await openImport(actor);
    await actor.press(
      importDialog(actor.page()).getByRole('button', { name: '직접 기록', exact: true }),
    );
    await expect(
      importDialog(actor.page()).getByRole('region', { name: '보관한 수동 초안' }),
    ).toHaveCount(0);
    await actor.press(
      importDialog(actor.page()).getByRole('button', { name: '가져오기 닫기', exact: true }),
    );
  });

  test(`edits who paid and who spent, and settles the same edit made from a stale screen on the other device (started on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const { actor, observer } = devices;
    const account = await sharedAccount(devices, '사람 정보');
    const record = {
      merchant: '사람 정보 카페',
      issuer: '시험카드',
      amountWon: 3000,
      category: '카페',
    };
    await recordManually(actor, record);
    const recorded = recordedRow(account.name, record);
    await expectLedgerViewsOnBoth(devices, { state: { rows: [recorded] }, viewer: account.name });

    await editPeople(actor, { merchant: record.merchant, field: '카드 소유자', person: '미확인' });
    await expect(
      actor.page().getByRole('status').filter({ hasText: '사람 정보를 저장했어요.' }),
    ).toBeVisible();
    await expectLedgerViews(actor, {
      state: { rows: [{ ...recorded, cardHolder: '미확인' }] },
      viewer: account.name,
    });

    // The observer still shows the record before that edit, so its save conflicts; it keeps its own values.
    await editPeople(observer, {
      merchant: record.merchant,
      field: '실제 소비자',
      person: '미확인',
    });
    const staleConflict = observer.page().getByRole('region', { name: '소비 내역 수정 충돌' });
    await expect(
      staleConflict.getByRole('heading', {
        name: `${record.merchant} 내역이 다른 기기에서 바뀌었어요`,
        exact: true,
      }),
    ).toBeVisible();
    await observer.press(
      staleConflict.getByRole('button', { name: '요청 값으로 다시 저장', exact: true }),
    );
    await expect(
      observer.page().getByRole('status').filter({ hasText: '사람 정보를 저장했어요.' }),
    ).toBeVisible();
    const resaved = { ...recorded, spender: '미확인' };
    await expectLedgerViews(observer, { state: { rows: [resaved] }, viewer: account.name });

    // Now the actor is the stale one; it takes the server's values instead of its own.
    await editPeople(actor, { merchant: record.merchant, field: '실제 소비자', person: '미확인' });
    const actorConflict = actor.page().getByRole('region', { name: '소비 내역 수정 충돌' });
    await actor.press(actorConflict.getByRole('button', { name: '최신 내역 사용', exact: true }));
    await expect(
      actor.page().getByRole('status').filter({ hasText: '서버의 최신 내역을 불러왔어요.' }),
    ).toBeVisible();
    await expectLedgerViewsOnBoth(devices, { state: { rows: [resaved] }, viewer: account.name });
  });
}

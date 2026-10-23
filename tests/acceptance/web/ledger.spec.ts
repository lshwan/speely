import { openTab, signIn, signUp } from '../../device/helpers/account-screens';
import type { Device } from '../../device/helpers/devices';
import {
  fillManualRecord,
  importDialog,
  openImport,
  recordManually,
  transactionRow,
} from '../../device/helpers/ledger-screens';
import {
  expectLedgerViews,
  expectLedgerViewsOnBoth,
  recordedRow,
  type LedgerRow,
} from '../../device/helpers/ledger-views';
import { expect, test } from '../helpers/acceptance-test';
import type { AccountRegistry } from '../helpers/synthetic-accounts';

// Manual records, linked refunds, duplicate review, encrypted drafts and the people on a record, on two browsers.

type TwoBrowsers = { actor: Device; observer: Device };

/** One account signed up in this browser and signed in on a second one. */
async function oneAccountTwoBrowsers(
  {
    onWeb,
    openWeb,
    accounts,
  }: { onWeb: Device; openWeb: () => Promise<Device>; accounts: AccountRegistry },
  name: string,
): Promise<{ account: { name: string }; devices: TwoBrowsers }> {
  const account = accounts.create(name);
  await signUp(onWeb, account);
  const observer = await openWeb();
  await signIn(observer, account);
  return { account, devices: { actor: onWeb, observer } };
}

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

test('[W05] records purchases and a linked refund with exact won totals, refuses an over-refund, and both browsers agree', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const { account, devices } = await oneAccountTwoBrowsers(
    { onWeb, openWeb, accounts },
    '수동 기록',
  );
  const { actor } = devices;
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
  await recordManually(actor, snack);
  const rows: LedgerRow[] = [recordedRow(account.name, cafe), recordedRow(account.name, snack)];

  const refund = {
    merchant: '수동 기록 카페 환불',
    issuer: '시험카드',
    amountWon: 2300,
    refundOfMerchant: cafe.merchant,
  };
  await recordManually(actor, refund);
  rows.push({ ...recordedRow(account.name, { ...refund, category: cafe.category }), refund: true });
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
});

test('[W06] asks whether a same-day same-amount record is the same payment, and links or keeps it as told', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const { account, devices } = await oneAccountTwoBrowsers(
    { onWeb, openWeb, accounts },
    '중복 확인',
  );
  const { actor } = devices;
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
    switch (choice) {
      case 'same': {
        const sameValue = await resolution
          .locator('option')
          .filter({ hasText: `같은 거래: ${original.merchant} · ` })
          .getAttribute('value');
        if (!sameValue) throw new Error('the duplicate review offers no existing record');
        await resolution.selectOption(sameValue);
        break;
      }
      case 'separate':
        await resolution.selectOption('separate');
        rows.push(recordedRow(account.name, { merchant, amountWon: 6000, category: '식비' }));
        break;
      default: {
        const unhandled: never = choice;
        throw new Error(`Unknown choice ${String(unhandled)}`);
      }
    }
    await actor.press(dialog.getByRole('button', { name: '중복 확인 후 저장', exact: true }));
    await expect(dialog).toBeHidden();
    await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });
  }
});

test('[W07] keeps an encrypted manual draft across a reload, and saves it once', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const { account, devices } = await oneAccountTwoBrowsers(
    { onWeb, openWeb, accounts },
    '수동 초안',
  );
  const { actor } = devices;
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
  // A draft stays in the browser that kept it; nothing reaches the ledger.
  await expectLedgerViewsOnBoth(devices, { state: { rows: [] }, viewer: account.name });

  await actor.restart();
  const resumed = await openImport(actor);
  await actor.press(resumed.getByRole('button', { name: '직접 기록', exact: true }));
  const draft = resumed.getByRole('region', { name: '보관한 수동 초안' });
  await expect(draft).toContainText(`${stew.merchant} · 8800`);
  await actor.press(draft.getByRole('button', { name: '보관한 초안 이어 쓰기', exact: true }));
  await expect(resumed.getByLabel('금액', { exact: true })).toHaveValue('8800');
  await actor.press(resumed.getByRole('button', { name: '기록 저장', exact: true }));
  await expect(resumed).toBeHidden();
  await expectLedgerViewsOnBoth(devices, {
    state: { rows: [recordedRow(account.name, stew)] },
    viewer: account.name,
  });

  await openImport(actor);
  const reopened = importDialog(actor.page());
  await actor.press(reopened.getByRole('button', { name: '직접 기록', exact: true }));
  await expect(reopened.getByRole('region', { name: '보관한 수동 초안' })).toHaveCount(0);
  await actor.press(reopened.getByRole('button', { name: '가져오기 닫기', exact: true }));
});

test('[W08] edits who paid and who spent, and settles the same edit made from a stale screen in the other browser', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const { account, devices } = await oneAccountTwoBrowsers(
    { onWeb, openWeb, accounts },
    '사람 정보',
  );
  const { actor, observer } = devices;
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
  await editPeople(observer, { merchant: record.merchant, field: '실제 소비자', person: '미확인' });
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

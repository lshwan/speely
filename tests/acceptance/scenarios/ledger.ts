import { expect } from '@playwright/test';
import { openTab, type SyntheticAccount } from '../../device/helpers/account-screens';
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
} from '../../device/helpers/ledger-views';
import { expectFailedLoad } from '../helpers/browser-guards';
import type { DevicePair } from '../helpers/device-pair';

// Steps shared by the web and phone cases: the manual draft, the people on a record and the offline outbox.

const resendTimeoutMs = 30000;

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

/** A manual draft kept on the actor survives its restart, reaches the ledger once when saved, and is gone after. */
export async function keepManualDraft(
  devices: DevicePair,
  account: SyntheticAccount,
): Promise<void> {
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
  const reopened = importDialog(actor.page());
  await actor.press(reopened.getByRole('button', { name: '직접 기록', exact: true }));
  await expect(reopened.getByRole('region', { name: '보관한 수동 초안' })).toHaveCount(0);
  await actor.press(reopened.getByRole('button', { name: '가져오기 닫기', exact: true }));
}

/** Who paid and who spent, edited on the actor, then the same edit from each side's stale screen settled. */
export async function editPeopleFromStaleScreens(
  devices: DevicePair,
  account: SyntheticAccount,
): Promise<void> {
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

  expectFailedLoad('409', 'each stale-screen save is refused as a conflict');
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
}

/**
 * A record saved on the actor while it is offline waits in its outbox, then reaches the ledger exactly once after
 * a restart, alongside what the observer recorded meanwhile.
 */
export async function sendOfflineRecordOnce(
  devices: DevicePair,
  {
    account,
    whileOffline,
  }: { account: SyntheticAccount; whileOffline: (work: () => Promise<void>) => Promise<void> },
): Promise<void> {
  const { actor, observer } = devices;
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

  expectFailedLoad('net::ERR_INTERNET_DISCONNECTED', "the offline device's saves fail to load");
  await whileOffline(async () => {
    const dialog = await openImport(actor);
    await fillManualRecord(actor, snack);
    await actor.press(dialog.getByRole('button', { name: '기록 저장', exact: true }));
    await expect(dialog.getByRole('region', { name: '보관된 등록 요청' })).toContainText(
      '오프라인 분식 · 7,300원',
    );
    await recordManually(observer, bookstore);
    // Nothing reached the server yet: the connected device has only its own record.
    await expectLedgerViews(observer, {
      state: { rows: [recordedRow(account.name, bookstore)] },
      viewer: account.name,
    });
  });

  await actor.restart();
  const dialog = await openImport(actor);
  await actor.press(dialog.getByRole('button', { name: '보관한 요청 다시 보내기', exact: true }));
  await expect(dialog).toBeHidden({ timeout: resendTimeoutMs });
  const rows = [recordedRow(account.name, snack), recordedRow(account.name, bookstore)];
  await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });

  // The resend used the stored request id, so another start finds nothing left to send and nothing doubles.
  await actor.restart();
  const reopened = await openImport(actor);
  await expect(reopened.getByRole('region', { name: '보관된 등록 요청' })).toHaveCount(0);
  await actor.press(reopened.getByRole('button', { name: '가져오기 닫기', exact: true }));
  await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });
}

import { fillManualRecord, openImport, recordManually } from '../../device/helpers/ledger-screens';
import {
  expectLedgerViewsOnBoth,
  recordedRow,
  type LedgerRow,
} from '../../device/helpers/ledger-views';
import { expect, test } from '../helpers/acceptance-test';
import { expectFailedLoad } from '../helpers/browser-guards';
import { editPeopleFromStaleScreens, keepManualDraft } from '../scenarios/ledger';
import { signUpOnTwoBrowsers } from '../helpers/device-pair';

// Manual records, linked refunds, duplicate review, encrypted drafts and the people on a record, on two browsers.

test('[W05] records purchases and a linked refund with exact won totals, refuses an over-refund, and both browsers agree', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  expectFailedLoad('400', 'the over-refund is refused');
  const account = accounts.create('수동 기록');
  const devices = await signUpOnTwoBrowsers({ onWeb, openWeb }, account);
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
  expectFailedLoad('409', 'a same-day same-amount record is held for duplicate review');
  const account = accounts.create('중복 확인');
  const devices = await signUpOnTwoBrowsers({ onWeb, openWeb }, account);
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
  const account = accounts.create('수동 초안');
  await keepManualDraft(await signUpOnTwoBrowsers({ onWeb, openWeb }, account), account);
});

test('[W08] edits who paid and who spent, and settles the same edit made from a stale screen in the other browser', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const account = accounts.create('사람 정보');
  await editPeopleFromStaleScreens(await signUpOnTwoBrowsers({ onWeb, openWeb }, account), account);
});

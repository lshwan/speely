import {
  authForm,
  expectSignInRefused,
  openTab,
  signIn,
  signOut,
  signUp,
} from '../../device/helpers/account-screens';
import { registerDrafts } from '../../device/helpers/import-screens';
import { recordManually, seoulToday } from '../../device/helpers/ledger-screens';
import {
  expectLedgerViews,
  expectLedgerViewsOnBoth,
  recordedRow,
  type LedgerRow,
} from '../../device/helpers/ledger-views';
import { createInvite, joinLedger, ownedLedgerId } from '../../device/helpers/sharing-screens';
import { savedAmountsWon, signUpByApi } from '../helpers/account-api';
import {
  confirmDeletion,
  previewDeletion,
  remoteErasureCheckMs,
} from '../helpers/account-deletion';
import { readCardText, suggestedRows } from '../helpers/card-text-import';
import { chooseLedger } from '../helpers/ledger-choice';
import { expect, test } from '../helpers/phone-acceptance-test';
import { cardMessages, cardRows } from '../helpers/synthetic-card-text';

// The installed Android app against the deployment, with a desktop browser as the second device: accounts, records,
// Jev reading, sharing, the system bars and erasure after a deletion made elsewhere.

test('[P01] signs up, records a purchase and a linked refund on the phone, keeps the session across relaunches, and the browser agrees', async ({
  onPhone,
  onWeb,
  accounts,
}) => {
  const account = accounts.create('폰 수동 기록');
  await signUp(onPhone, account);
  const lunch = { merchant: '폰 기록 국밥', issuer: '시험카드', amountWon: 9800, category: '식비' };
  const refund = {
    merchant: '폰 기록 국밥 환불',
    issuer: '시험카드',
    amountWon: 1800,
    refundOfMerchant: lunch.merchant,
  };
  await recordManually(onPhone, lunch);
  await recordManually(onPhone, refund);
  const rows: LedgerRow[] = [
    recordedRow(account.name, lunch),
    { ...recordedRow(account.name, { ...refund, category: lunch.category }), refund: true },
  ];

  await signIn(onWeb, account);
  await expectLedgerViewsOnBoth(
    { actor: onPhone, observer: onWeb },
    { state: { rows }, viewer: account.name },
  );
  // A relaunch is a cold start of the app: the session survives it.
  await onPhone.restart();
  await expectLedgerViews(onPhone, { state: { rows }, viewer: account.name });

  await signOut(onPhone);
  await signIn(onPhone, account);
  await expectLedgerViews(onPhone, { state: { rows }, viewer: account.name });
});

// The phone and the HTTP API only: the upgrade rehearsal runs this with the previous release's app against the
// candidate server, where a browser would be the candidate's web app.
test('[P18] signs an existing account in on the phone, records a purchase the server stores to the won, and the session and the record survive a relaunch and a new sign-in', async ({
  onPhone,
  accounts,
  target,
  traces,
}) => {
  const account = accounts.create('폰 기존 계정');
  const session = await signUpByApi({ origin: target.origin, traces }, account);
  try {
    await signIn(onPhone, account);
    const dinner = {
      merchant: '폰 기존 계정 칼국수',
      issuer: '시험카드',
      amountWon: 11300,
      category: '식비',
    };
    await recordManually(onPhone, dinner);
    const rows: LedgerRow[] = [recordedRow(account.name, dinner)];
    await expectLedgerViews(onPhone, { state: { rows }, viewer: account.name });
    expect(await savedAmountsWon(session)).toEqual([dinner.amountWon]);

    await onPhone.restart();
    await expectLedgerViews(onPhone, { state: { rows }, viewer: account.name });
    await signOut(onPhone);
    await signIn(onPhone, account);
    await expectLedgerViews(onPhone, { state: { rows }, viewer: account.name });
  } finally {
    await session.context.dispose();
  }
});

test('[P02] the phone reads synthetic card text through Jev with exact amounts, and review confirmed in the browser shows on the phone', async ({
  onPhone,
  onWeb,
  accounts,
}) => {
  const account = accounts.create('폰 Jev 읽기');
  await signUp(onPhone, account);
  const rows = cardRows(seoulToday());
  await readCardText(onPhone, cardMessages(rows), rows.length);
  expect(await registerDrafts(onPhone)).toBe('saved');
  const pending = suggestedRows(account.name, rows);

  await signIn(onWeb, account);
  const devices = { actor: onPhone, observer: onWeb };
  await expectLedgerViewsOnBoth(devices, { state: { rows: pending }, viewer: account.name });

  await openTab(onWeb, '분류 확인');
  await onWeb.press(onWeb.page().getByRole('button', { name: '제안대로 모두 확인', exact: true }));
  await expect(
    onWeb.page().getByRole('status').filter({ hasText: '분류를 모두 확인했어요.' }),
  ).toBeVisible();
  const confirmed: LedgerRow[] = pending.map(row => ({ ...row, status: 'confirmed' }));
  await expectLedgerViewsOnBoth(
    { actor: onWeb, observer: onPhone },
    { state: { rows: confirmed }, viewer: account.name },
  );
});

test('[P03] a ledger shared from the browser is joined on the phone, and records from each side show on the other', async ({
  onPhone,
  onWeb,
  accounts,
}) => {
  const owner = accounts.create('브라우저 주인');
  const partner = accounts.create('폰 짝꿍');
  await signUp(onWeb, owner);
  const groceries = {
    merchant: '폰 공유 장보기',
    issuer: '주인카드',
    amountWon: 27000,
    category: '장보기',
  };
  await recordManually(onWeb, groceries);
  const token = await createInvite(onWeb);

  await signUp(onPhone, partner);
  await joinLedger(onPhone, token);
  const sharedId = await ownedLedgerId(onWeb);
  await chooseLedger(onPhone, sharedId);
  const rows: LedgerRow[] = [recordedRow(owner.name, groceries)];
  await expectLedgerViews(onPhone, { state: { rows }, viewer: partner.name });

  const taxi = { merchant: '폰 공유 택시', issuer: '짝꿍카드', amountWon: 11200, category: '교통' };
  await recordManually(onPhone, taxi);
  rows.push(recordedRow(partner.name, taxi));
  await expectLedgerViews(onPhone, { state: { rows }, viewer: partner.name });
  await onWeb.restart();
  await expectLedgerViews(onWeb, { state: { rows }, viewer: owner.name });
});

test("[P04] asks Android for dark status and navigation bar icons over the app's light canvas", async ({
  onPhone,
  phone,
  accounts,
}) => {
  await signUp(onPhone, accounts.create('폰 시스템 표시줄'));
  await openTab(onPhone, '나의 다이어리');
  const windows = (await phone.adb.run('shell', 'dumpsys', 'window')).stdout;
  const appearance = /mLastAppearance=(.*)/.exec(windows)?.[1] ?? '';
  expect(appearance.split(' ')).toEqual(
    expect.arrayContaining(['LIGHT_STATUS_BARS', 'LIGHT_NAVIGATION_BARS']),
  );
});

test('[P06] an account deleted in the browser is erased from the open phone app, which signs out and can no longer sign in', async ({
  onPhone,
  onWeb,
  accounts,
}) => {
  const account = accounts.create('폰 원격 탈퇴');
  await signUp(onPhone, account);
  const bakery = {
    merchant: '폰 탈퇴 빵집',
    issuer: '시험카드',
    amountWon: 4700,
    category: '식비',
  };
  await recordManually(onPhone, bakery);
  await signIn(onWeb, account);
  await expectLedgerViews(onWeb, {
    state: { rows: [recordedRow(account.name, bakery)] },
    viewer: account.name,
  });

  const panel = await previewDeletion(onWeb);
  await expect(panel).toContainText('내 거래 1건(공유 0건), 개인 대시보드 0개를 삭제합니다.');
  await confirmDeletion(onWeb, account);
  await expect(authForm(onWeb.page())).toBeVisible();
  accounts.deleted(account);

  await expect(authForm(onPhone.page())).toBeVisible({ timeout: remoteErasureCheckMs });
  await expectSignInRefused(onPhone, account);
});

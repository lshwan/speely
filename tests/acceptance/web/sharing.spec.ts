import { randomUUID } from 'node:crypto';
import { openSettings, openTab, signUp } from '../../device/helpers/account-screens';
import { recordManually, seoulToday, transactionRow } from '../../device/helpers/ledger-screens';
import { expectLedgerViews, recordedRow, type LedgerRow } from '../../device/helpers/ledger-views';
import {
  createInvite,
  joinLedger,
  joinedLedgerId,
  ownedLedgerId,
  submitInvite,
} from '../../device/helpers/sharing-screens';
import { confirmedPurchase, signUpByApi } from '../helpers/account-api';
import { expect, test } from '../helpers/acceptance-test';
import { expectFailedLoad } from '../helpers/browser-guards';
import { chooseLedger } from '../helpers/ledger-choice';

// Sharing between two synthetic accounts in two browsers, and a third account that must reach nothing of theirs.

test('[W12] shares a ledger with another account: exact shared totals, names, people and a shared category in both browsers; an invite works once', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  expectFailedLoad('400', 'the invite is refused when used a second time');
  const owner = accounts.create('공유 주인');
  const partner = accounts.create('공유 짝꿍');
  await signUp(onWeb, owner);
  const groceries = {
    merchant: '공유 장보기',
    issuer: '주인카드',
    amountWon: 21000,
    category: '장보기',
  };
  await recordManually(onWeb, groceries);
  const token = await createInvite(onWeb);

  const partnerWeb = await openWeb();
  await signUp(partnerWeb, partner);
  await joinLedger(partnerWeb, token);
  const sharedId = await joinedLedgerId(partnerWeb);
  await chooseLedger(partnerWeb, sharedId);
  const rows: LedgerRow[] = [recordedRow(owner.name, groceries)];
  await expectLedgerViews(partnerWeb, { state: { rows }, viewer: partner.name });

  const cafe = { merchant: '공유 카페', issuer: '짝꿍카드', amountWon: 6500, category: '카페' };
  await recordManually(partnerWeb, cafe);
  rows.push(recordedRow(partner.name, cafe));
  await expectLedgerViews(partnerWeb, { state: { rows }, viewer: partner.name });
  await onWeb.restart();
  await expectLedgerViews(onWeb, { state: { rows }, viewer: owner.name });

  await submitInvite(partnerWeb, token);
  await expect(
    partnerWeb.page().getByRole('alert').filter({ hasText: '만료되었거나 사용한 초대입니다.' }),
  ).toBeVisible();
  await openTab(onWeb, '함께 쓰기');
  await expect(onWeb.page().locator('.member-row').filter({ hasText: partner.name })).toContainText(
    '함께 기록 중',
  );

  // The owner says the partner spent the groceries.
  await openTab(onWeb, '소비 내역');
  const ownerRow = transactionRow(onWeb.page(), groceries.merchant);
  await onWeb.press(ownerRow.getByLabel(`${groceries.merchant} 사람 정보 수정`, { exact: true }));
  await ownerRow
    .getByRole('combobox', { name: `${groceries.merchant} 실제 소비자`, exact: true })
    .selectOption({ label: partner.name });
  await onWeb.press(ownerRow.getByRole('button', { name: '사람 정보 저장', exact: true }));
  await expect(
    onWeb.page().getByRole('status').filter({ hasText: '사람 정보를 저장했어요.' }),
  ).toBeVisible();
  rows[0] = { ...rows[0], spender: partner.name };
  await expectLedgerViews(onWeb, { state: { rows }, viewer: owner.name });
  await partnerWeb.restart();
  await chooseLedger(partnerWeb, sharedId);
  await expectLedgerViews(partnerWeb, { state: { rows }, viewer: partner.name });

  await openSettings(onWeb);
  const categories = onWeb
    .page()
    .locator('section')
    .filter({
      has: onWeb.page().getByRole('heading', { name: '함께 쓰는 카테고리', exact: true }),
    });
  await categories.getByLabel('카테고리 이름', { exact: true }).fill('공동 생활비');
  await onWeb.press(categories.getByRole('button', { name: '공통 카테고리 추가', exact: true }));
  await expect(
    categories.getByRole('textbox', { name: '공동 생활비 이름', exact: true }),
  ).toBeVisible();

  await partnerWeb.restart();
  await chooseLedger(partnerWeb, sharedId);
  const bills = {
    merchant: '공유 관리비',
    issuer: '짝꿍카드',
    amountWon: 88000,
    category: '공동 생활비',
  };
  await recordManually(partnerWeb, bills);
  rows.push(recordedRow(partner.name, bills));
  await expectLedgerViews(partnerWeb, { state: { rows }, viewer: partner.name });
  await onWeb.restart();
  await expectLedgerViews(onWeb, { state: { rows }, viewer: owner.name });
});

test("[W13] refuses a cancelled invite, switching ledgers shows only the chosen ledger's records, and a third account reaches nothing of the shared ledger", async ({
  onWeb,
  openWeb,
  accounts,
  target,
  traces,
}) => {
  expectFailedLoad('400', 'the cancelled invite is refused');
  const host = accounts.create('초대한 쪽');
  const guest = accounts.create('초대받은 쪽');
  await signUp(onWeb, host);
  const bookstore = {
    merchant: '호스트 가계부 서점',
    issuer: '호스트카드',
    amountWon: 17000,
    category: '문화',
  };
  await recordManually(onWeb, bookstore);
  const hostLedger = await ownedLedgerId(onWeb);

  const cancelled = await createInvite(onWeb);
  await onWeb.press(onWeb.page().getByRole('button', { name: '초대 코드 취소', exact: true }));
  await expect(
    onWeb
      .page()
      .getByRole('status')
      .filter({ hasText: '초대 코드를 취소했어요. 이미 참여한 멤버는 유지됩니다.' }),
  ).toBeVisible();

  const guestWeb = await openWeb();
  await signUp(guestWeb, guest);
  const pharmacy = {
    merchant: '게스트 가계부 약국',
    issuer: '게스트카드',
    amountWon: 4200,
    category: '의료',
  };
  await recordManually(guestWeb, pharmacy);
  const guestLedger = await ownedLedgerId(guestWeb);
  const guestOwn = [recordedRow(guest.name, pharmacy)];
  const hostOwn = [recordedRow(host.name, bookstore)];
  await submitInvite(guestWeb, cancelled);
  await expect(
    guestWeb.page().getByRole('alert').filter({ hasText: '만료되었거나 사용한 초대입니다.' }),
  ).toBeVisible();
  await guestWeb.press(guestWeb.page().getByRole('button', { name: '오류 닫기', exact: true }));
  await expectLedgerViews(guestWeb, { state: { rows: guestOwn }, viewer: guest.name });

  await joinLedger(guestWeb, await createInvite(onWeb));
  await chooseLedger(guestWeb, hostLedger);
  await expectLedgerViews(guestWeb, { state: { rows: hostOwn }, viewer: guest.name });
  await chooseLedger(guestWeb, guestLedger);
  await expectLedgerViews(guestWeb, { state: { rows: guestOwn }, viewer: guest.name });

  // A third account knows the shared ledger's id and tries everything a member could do.
  const outsider = await signUpByApi({ origin: target.origin, traces }, accounts.create('제3자'));
  try {
    const refused = [
      await outsider.context.get(`/api/groups/${hostLedger}/transactions`),
      await outsider.context.post(`/api/groups/${hostLedger}/transactions`, {
        headers: outsider.writeHeaders,
        data: {
          transactions: [
            confirmedPurchase({
              merchant: '침입 기록',
              amountWon: 1000,
              date: seoulToday(),
              time: '12:00',
              category: '기타',
            }),
          ],
        },
      }),
      await outsider.context.post(`/api/groups/${hostLedger}/invites`, {
        headers: outsider.writeHeaders,
      }),
      await outsider.context.post(`/api/groups/${hostLedger}/categories`, {
        headers: outsider.writeHeaders,
        data: { name: `침입 ${randomUUID().slice(0, 4)}`, baseCategory: '식비' },
      }),
      await outsider.context.post(`/api/groups/${hostLedger}/chat`, {
        headers: outsider.writeHeaders,
        data: { prompt: '이번 달 얼마 썼어?' },
      }),
    ];
    for (const response of refused)
      expect([403, 404], new URL(response.url()).pathname).toContain(response.status());
  } finally {
    await outsider.context.dispose();
  }
  await onWeb.restart();
  await expectLedgerViews(onWeb, { state: { rows: hostOwn }, viewer: host.name });
});

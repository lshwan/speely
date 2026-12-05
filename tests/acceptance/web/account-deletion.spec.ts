import {
  authForm,
  expectSignInRefused,
  openTab,
  signIn,
  signUp,
} from '../../device/helpers/account-screens';
import type { Device } from '../../device/helpers/devices';
import { recordManually } from '../../device/helpers/ledger-screens';
import { expectLedgerViews, recordedRow } from '../../device/helpers/ledger-views';
import {
  createInvite,
  joinLedger,
  joinedLedgerId,
  webAccountSummary,
} from '../../device/helpers/sharing-screens';
import { expect, test } from '../helpers/acceptance-test';
import {
  confirmDeletion,
  previewDeletion,
  remoteErasureCheckMs,
} from '../helpers/account-deletion';
import { chooseLedger } from '../helpers/ledger-choice';

// Account deletion: the other open browser erases its own copy, and a shared ledger is handed on.

/** Whether anything the app keeps in the browser's storage still names this account. */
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

test('[W21] a deletion made in one browser reaches the other open browser, which erases its own copy and signs out', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const account = accounts.create('다른 기기에서 탈퇴');
  await signUp(onWeb, account);
  const bakery = {
    merchant: '탈퇴 전 빵집',
    issuer: '시험카드',
    amountWon: 5200,
    category: '식비',
  };
  await recordManually(onWeb, bakery);
  const deleting = await openWeb();
  await signIn(deleting, account);
  await expectLedgerViews(deleting, {
    state: { rows: [recordedRow(account.name, bakery)] },
    viewer: account.name,
  });
  const { user } = await webAccountSummary(onWeb);
  expect(await storageMentions(onWeb, user.id)).toBe(true);

  const panel = await previewDeletion(deleting);
  await expect(panel).toContainText('내 거래 1건(공유 0건), 개인 대시보드 0개를 삭제합니다.');
  await confirmDeletion(deleting, account);
  await expect(authForm(deleting.page())).toBeVisible();
  accounts.deleted(account);

  await expect(authForm(onWeb.page())).toBeVisible({ timeout: remoteErasureCheckMs });
  // A refused request can show the form before the signed-out deletion check erases the browser.
  await expect
    .poll(() => storageMentions(onWeb, user.id), { timeout: remoteErasureCheckMs })
    .toBe(false);
  await expectSignInRefused(onWeb, account);
});

test("[W22] deleting an account hands its shared ledger to the partner, whose views lose only the leaver's records", async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const owner = accounts.create('떠나는 주인');
  const partner = accounts.create('남는 짝꿍');
  await signUp(onWeb, owner);
  const market = {
    merchant: '떠나는 주인 마트',
    issuer: '주인카드',
    amountWon: 10000,
    category: '장보기',
  };
  await recordManually(onWeb, market);
  const token = await createInvite(onWeb);

  const partnerWeb = await openWeb();
  await signUp(partnerWeb, partner);
  await joinLedger(partnerWeb, token);
  const sharedId = await joinedLedgerId(partnerWeb);
  await chooseLedger(partnerWeb, sharedId);
  const pharmacy = {
    merchant: '남는 짝꿍 약국',
    issuer: '짝꿍카드',
    amountWon: 3000,
    category: '의료',
  };
  await recordManually(partnerWeb, pharmacy);
  const remaining = recordedRow(partner.name, pharmacy);
  await expectLedgerViews(partnerWeb, {
    state: { rows: [recordedRow(owner.name, market), remaining] },
    viewer: partner.name,
  });

  const panel = await previewDeletion(onWeb);
  await expect(panel).toContainText('내 거래 1건(공유 1건), 개인 대시보드 0개를 삭제합니다.');
  await panel.getByRole('combobox').selectOption({ label: partner.name });
  await confirmDeletion(onWeb, owner);
  await expect(authForm(onWeb.page())).toBeVisible();
  accounts.deleted(owner);
  await expectSignInRefused(onWeb, owner);

  await partnerWeb.restart();
  const summary = await webAccountSummary(partnerWeb);
  expect(summary.groups.find(group => group.id === sharedId)?.ownerId).toBe(summary.user.id);
  await chooseLedger(partnerWeb, sharedId);
  await expectLedgerViews(partnerWeb, { state: { rows: [remaining] }, viewer: partner.name });
  await openTab(partnerWeb, '함께 쓰기');
  await expect(partnerWeb.page().locator('.member-row')).toHaveCount(1);
});

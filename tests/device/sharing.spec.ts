import { expect } from '@playwright/test';
import { openSettings, openTab, signUp, syntheticAccount } from './helpers/account-screens';
import { devicesFor, startingDevices, type Device } from './helpers/devices';
import { recordManually, transactionRow, wonText } from './helpers/ledger-screens';
import {
  expectLedgerViews,
  expectLedgerViewsOnBoth,
  recordedRow,
  type LedgerRow,
} from './helpers/ledger-views';
import { test } from './helpers/phone-session';
import {
  createInvite,
  joinLedger,
  joinedLedgerId,
  ledgerPicker,
  ownedLedgerId,
  selectLedger,
  submitInvite,
} from './helpers/sharing-screens';

// Sharing between two synthetic accounts, one on each device; each flow runs with either device owning the ledger.

/** The shared ledger's id, read through the web device's session whichever side owns it. */
async function sharedLedgerId({ owner, web }: { owner: Device; web: Device }): Promise<string> {
  return owner === web ? ownedLedgerId(web) : joinedLedgerId(web);
}

for (const startedOn of startingDevices) {
  test(`shares a ledger with another account: exact shared totals, names, people and shared categories on both devices (owned on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const { actor: ownerDevice, observer: partnerDevice } = devicesFor(startedOn, {
      onPhone,
      onWeb,
    });
    const owner = syntheticAccount('공유 주인');
    const partner = syntheticAccount('공유 짝꿍');
    await signUp(ownerDevice, owner);
    const groceries = {
      merchant: '공유 장보기',
      issuer: '주인카드',
      amountWon: 21000,
      category: '장보기',
    };
    await recordManually(ownerDevice, groceries);
    const token = await createInvite(ownerDevice);

    await signUp(partnerDevice, partner);
    await joinLedger(partnerDevice, token);
    const sharedId = await sharedLedgerId({ owner: ownerDevice, web: onWeb });
    await selectLedger(partnerDevice, sharedId);
    const rows: LedgerRow[] = [recordedRow(owner.name, groceries)];
    await expectLedgerViews(partnerDevice, { state: { rows }, viewer: partner.name });

    const cafe = { merchant: '공유 카페', issuer: '짝꿍카드', amountWon: 6500, category: '카페' };
    await recordManually(partnerDevice, cafe);
    rows.push(recordedRow(partner.name, cafe));
    await expectLedgerViewsOnBoth(
      { actor: partnerDevice, observer: ownerDevice },
      { state: { rows }, viewer: partner.name, observerViewer: owner.name },
    );

    // An invite works once.
    await submitInvite(partnerDevice, token);
    await expect(
      partnerDevice
        .page()
        .getByRole('alert')
        .filter({ hasText: '만료되었거나 사용한 초대입니다.' }),
    ).toBeVisible();

    await openTab(ownerDevice, '함께 쓰기');
    await expect(
      ownerDevice.page().locator('.member-row').filter({ hasText: partner.name }),
    ).toContainText('함께 기록 중');

    // The owner says the partner spent the groceries.
    await openTab(ownerDevice, '소비 내역');
    const ownerRow = transactionRow(ownerDevice.page(), groceries.merchant);
    await ownerDevice.press(
      ownerRow.getByLabel(`${groceries.merchant} 사람 정보 수정`, { exact: true }),
    );
    await ownerRow
      .getByRole('combobox', { name: `${groceries.merchant} 실제 소비자`, exact: true })
      .selectOption({ label: partner.name });
    await ownerDevice.press(ownerRow.getByRole('button', { name: '사람 정보 저장', exact: true }));
    await expect(
      ownerDevice.page().getByRole('status').filter({ hasText: '사람 정보를 저장했어요.' }),
    ).toBeVisible();
    rows[0] = { ...rows[0], spender: partner.name };
    await expectLedgerViewsOnBoth(
      { actor: ownerDevice, observer: partnerDevice },
      {
        state: { rows },
        viewer: owner.name,
        observerViewer: partner.name,
        observerLedgerId: sharedId,
      },
    );

    await openSettings(ownerDevice);
    const categories = ownerDevice
      .page()
      .locator('section')
      .filter({
        has: ownerDevice.page().getByRole('heading', { name: '함께 쓰는 카테고리', exact: true }),
      });
    await categories.getByLabel('카테고리 이름', { exact: true }).fill('공동 생활비');
    await ownerDevice.press(
      categories.getByRole('button', { name: '공통 카테고리 추가', exact: true }),
    );
    await expect(
      categories.getByRole('textbox', { name: '공동 생활비 이름', exact: true }),
    ).toBeVisible();

    await partnerDevice.restart();
    await selectLedger(partnerDevice, sharedId);
    const bills = {
      merchant: '공유 관리비',
      issuer: '짝꿍카드',
      amountWon: 88000,
      category: '공동 생활비',
    };
    await recordManually(partnerDevice, bills);
    rows.push(recordedRow(partner.name, bills));
    await expectLedgerViewsOnBoth(
      { actor: partnerDevice, observer: ownerDevice },
      { state: { rows }, viewer: partner.name, observerViewer: owner.name },
    );
  });

  test(`refuses a cancelled invite, and switching ledgers shows only the chosen ledger's records and totals (hosted on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const { actor: hostDevice, observer: guestDevice } = devicesFor(startedOn, { onPhone, onWeb });
    const host = syntheticAccount('초대한 쪽');
    const guest = syntheticAccount('초대받은 쪽');
    await signUp(hostDevice, host);
    const bookstore = {
      merchant: '호스트 가계부 서점',
      issuer: '호스트카드',
      amountWon: 17000,
      category: '문화',
    };
    await recordManually(hostDevice, bookstore);

    const cancelled = await createInvite(hostDevice);
    await hostDevice.press(
      hostDevice.page().getByRole('button', { name: '초대 코드 취소', exact: true }),
    );
    await expect(
      hostDevice
        .page()
        .getByRole('status')
        .filter({ hasText: '초대 코드를 취소했어요. 이미 참여한 멤버는 유지됩니다.' }),
    ).toBeVisible();

    await signUp(guestDevice, guest);
    const pharmacy = {
      merchant: '게스트 가계부 약국',
      issuer: '게스트카드',
      amountWon: 4200,
      category: '의료',
    };
    await recordManually(guestDevice, pharmacy);
    const guestOwn = [recordedRow(guest.name, pharmacy)];
    const hostOwn = [recordedRow(host.name, bookstore)];
    // The guest's own ledger is the one on screen before joining; the web device reads its id while that holds.
    const guestLedger = guestDevice === onWeb ? await ownedLedgerId(onWeb) : undefined;
    await submitInvite(guestDevice, cancelled);
    await expect(
      guestDevice.page().getByRole('alert').filter({ hasText: '만료되었거나 사용한 초대입니다.' }),
    ).toBeVisible();
    await guestDevice.press(
      guestDevice.page().getByRole('button', { name: '오류 닫기', exact: true }),
    );
    await expectLedgerViews(guestDevice, { state: { rows: guestOwn }, viewer: guest.name });

    await joinLedger(guestDevice, await createInvite(hostDevice));
    const hostLedger = await sharedLedgerId({ owner: hostDevice, web: onWeb });
    const ownLedger = guestLedger ?? (await ledgerPicker(guestDevice).inputValue());

    await selectLedger(guestDevice, hostLedger);
    await expectLedgerViews(guestDevice, { state: { rows: hostOwn }, viewer: guest.name });
    await openTab(guestDevice, '소비 내역');
    await expect(transactionRow(guestDevice.page(), bookstore.merchant)).toContainText(
      `${host.name} 기록`,
    );

    await selectLedger(guestDevice, ownLedger);
    await expectLedgerViews(guestDevice, { state: { rows: guestOwn }, viewer: guest.name });
    await hostDevice.restart();
    await expectLedgerViews(hostDevice, { state: { rows: hostOwn }, viewer: host.name });
  });

  test(`filters the diary total by recorder, spender, merchant and dates across the shared ledger, and keeps the filters (owned on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const { actor: ownerDevice, observer: partnerDevice } = devicesFor(startedOn, {
      onPhone,
      onWeb,
    });
    const owner = syntheticAccount('필터 주인');
    const partner = syntheticAccount('필터 짝꿍');
    await signUp(ownerDevice, owner);
    const ownerCafe = {
      merchant: '주인 카페',
      issuer: '주인카드',
      amountWon: 3000,
      date: '2026-09-08',
      category: '카페',
    };
    await recordManually(ownerDevice, ownerCafe);
    const token = await createInvite(ownerDevice);

    await signUp(partnerDevice, partner);
    await joinLedger(partnerDevice, token);
    const sharedId = await sharedLedgerId({ owner: ownerDevice, web: onWeb });
    await selectLedger(partnerDevice, sharedId);
    const partnerRecords = [
      {
        merchant: '공유카페',
        issuer: '짝꿍카드',
        amountWon: 9000,
        date: '2026-09-08',
        category: '카페',
      },
      {
        merchant: '공유마트',
        issuer: '짝꿍카드',
        amountWon: 12000,
        date: '2026-09-08',
        category: '장보기',
      },
      {
        merchant: '공유카페',
        issuer: '짝꿍카드',
        amountWon: 5000,
        date: '2026-09-07',
        category: '카페',
      },
    ];
    for (const record of partnerRecords) await recordManually(partnerDevice, record);
    // Every record is dated before this month, so this month's widgets stay empty while 소비 내역 lists them all.
    const rows = [
      recordedRow(owner.name, ownerCafe),
      ...partnerRecords.map(record => recordedRow(partner.name, record)),
    ];
    await expectLedgerViewsOnBoth(
      { actor: partnerDevice, observer: ownerDevice },
      { state: { rows }, viewer: partner.name, observerViewer: owner.name },
    );

    const page = ownerDevice.page();
    const total = page.locator('.widget-total .big-money');
    await openTab(ownerDevice, '나의 다이어리');
    await ownerDevice.press(page.getByRole('button', { name: '다이어리 꾸미기', exact: true }));
    await ownerDevice.press(
      page
        .locator('.widget-total')
        .getByRole('button', { name: '이번 달, 우리의 소비 편집', exact: true }),
    );
    const inspector = page.locator('.inspector');
    await inspector.getByRole('combobox', { name: '소비 기간', exact: true }).selectOption('all');
    await expect(total).toHaveText(wonText(29000));
    const spender = inspector.getByRole('combobox', { name: '조회할 실제 소비자', exact: true });
    await spender.selectOption({ label: partner.name });
    await expect(total).toHaveText(wonText(26000));
    await spender.selectOption('');
    await inspector
      .getByRole('combobox', { name: '기록한 사람', exact: true })
      .selectOption({ label: partner.name });
    await expect(total).toHaveText(wonText(26000));
    await inspector.getByLabel('가맹점에 포함된 말', { exact: true }).fill('공유카페');
    await expect(total).toHaveText(wonText(14000));
    await inspector
      .getByRole('combobox', { name: '소비 기간', exact: true })
      .selectOption('custom');
    // A broad end date first, so the start date is never after it.
    await inspector.getByLabel('종료일', { exact: true }).fill('2099-12-31');
    await inspector.getByLabel('시작일', { exact: true }).fill('2026-09-08');
    await inspector.getByLabel('종료일', { exact: true }).fill('2026-09-08');
    await expect(total).toHaveText(wonText(9000));
    await ownerDevice.press(inspector.getByRole('button', { name: '요소 편집 닫기', exact: true }));
    await ownerDevice.press(page.getByRole('button', { name: '변경 저장', exact: true }));
    await expect(
      page.getByRole('status').filter({ hasText: '다이어리를 저장했어요.' }),
    ).toBeVisible();

    await ownerDevice.restart();
    await openTab(ownerDevice, '나의 다이어리');
    await expect(ownerDevice.page().locator('.widget-total .big-money')).toHaveText(wonText(9000));
    // The filters are the owner's diary only; the partner's diary still covers this month of the whole shared ledger.
    await partnerDevice.restart();
    await selectLedger(partnerDevice, sharedId);
    await expectLedgerViews(partnerDevice, { state: { rows }, viewer: partner.name });
  });
}

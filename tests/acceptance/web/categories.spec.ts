import { openSettings, openTab, signIn, signUp } from '../../device/helpers/account-screens';
import type { Device } from '../../device/helpers/devices';
import {
  csvColumns,
  csvTable,
  importTableByHand,
  pasteSource,
  previewTable,
  registerDrafts,
} from '../../device/helpers/import-screens';
import {
  openImport,
  recordManually,
  seoulToday,
  transactionRow,
} from '../../device/helpers/ledger-screens';
import {
  expectLedgerViews,
  expectLedgerViewsOnBoth,
  importedRow,
  recordedRow,
  type LedgerRow,
} from '../../device/helpers/ledger-views';
import { contributePattern, signUpByApi, type SyntheticPurchase } from '../helpers/account-api';
import { expect, test } from '../helpers/acceptance-test';
import type { AccountRegistry } from '../helpers/synthetic-accounts';

// Shared categories, personal rules, the pattern-improvement consent and pattern hints, on two browsers.

// The server's floor for a pattern hint: this many agreeing accounts outside the reader's own ledgers.
const patternDonorCount = 10;

function settingsPanel(device: Device, heading: string) {
  const page = device.page();
  return page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: heading, exact: true }) });
}

async function oneAccountTwoBrowsers(
  {
    onWeb,
    openWeb,
    accounts,
  }: { onWeb: Device; openWeb: () => Promise<Device>; accounts: AccountRegistry },
  name: string,
): Promise<{ account: { name: string }; devices: { actor: Device; observer: Device } }> {
  const account = accounts.create(name);
  await signUp(onWeb, account);
  const observer = await openWeb();
  await signIn(observer, account);
  return { account, devices: { actor: onWeb, observer } };
}

test('[W14] a shared category renamed, archived and restored relabels the list and the bars in both browsers', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const { account, devices } = await oneAccountTwoBrowsers(
    { onWeb, openWeb, accounts },
    '공통 카테고리',
  );
  const { actor } = devices;
  await openSettings(actor);
  const panel = settingsPanel(actor, '함께 쓰는 카테고리');
  await panel.getByLabel('카테고리 이름', { exact: true }).fill('아이 간식');
  await panel.getByRole('combobox', { name: '기본 분류', exact: true }).selectOption('식비');
  await actor.press(panel.getByRole('button', { name: '공통 카테고리 추가', exact: true }));
  await expect(panel.getByRole('textbox', { name: '아이 간식 이름', exact: true })).toHaveValue(
    '아이 간식',
  );

  const bakery = {
    merchant: '공통 카테고리 빵집',
    issuer: '시험카드',
    amountWon: 6400,
    category: '아이 간식',
  };
  const lunch = {
    merchant: '공통 카테고리 국밥',
    issuer: '시험카드',
    amountWon: 9000,
    category: '식비',
  };
  await recordManually(actor, bakery);
  await recordManually(actor, lunch);
  const rowsLabelled = (label: string): LedgerRow[] => [
    recordedRow(account.name, { ...bakery, category: label }),
    recordedRow(account.name, lunch),
  ];
  await expectLedgerViewsOnBoth(devices, {
    state: { rows: rowsLabelled('아이 간식') },
    viewer: account.name,
  });

  await openSettings(actor);
  await panel.getByRole('textbox', { name: '아이 간식 이름', exact: true }).fill('아이 간식비');
  await actor.press(panel.getByRole('button', { name: '이름 저장', exact: true }));
  await expect(panel.getByRole('textbox', { name: '아이 간식비 이름', exact: true })).toBeVisible();
  await expectLedgerViewsOnBoth(devices, {
    state: { rows: rowsLabelled('아이 간식비') },
    viewer: account.name,
  });

  // Archiving hides the category from new records; past records keep its name and their own bar.
  await openSettings(actor);
  await actor.press(panel.getByRole('button', { name: '보관', exact: true }));
  await expect(panel.locator('.group-category-row')).toContainText('식비 · 보관됨');
  const dialog = await openImport(actor);
  await actor.press(dialog.getByRole('button', { name: '직접 기록', exact: true }));
  await expect(
    dialog
      .getByRole('combobox', { name: '카테고리', exact: true })
      .getByRole('option', { name: '아이 간식비 (보관됨)' }),
  ).toHaveCount(0);
  await actor.press(dialog.getByRole('button', { name: '가져오기 닫기', exact: true }));
  await expectLedgerViewsOnBoth(devices, {
    state: { rows: rowsLabelled('아이 간식비') },
    viewer: account.name,
  });

  await openSettings(actor);
  await actor.press(panel.getByRole('button', { name: '다시 사용', exact: true }));
  await expect(panel.locator('.group-category-row')).not.toContainText('보관됨');
  await expectLedgerViewsOnBoth(devices, {
    state: { rows: rowsLabelled('아이 간식비') },
    viewer: account.name,
  });
});

test('[W15] a personal rule confirms matching imported rows without review, and deleting it stops it', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const { account, devices } = await oneAccountTwoBrowsers(
    { onWeb, openWeb, accounts },
    '분류 규칙',
  );
  const { actor, observer } = devices;
  const today = seoulToday();
  await openSettings(actor);
  const panel = settingsPanel(actor, '나의 분류 규칙');
  await panel.getByLabel('가맹점에 포함된 말', { exact: true }).fill('규칙카페');
  await panel.getByRole('combobox', { name: '분류', exact: true }).selectOption('카페');
  await panel.getByLabel('최대 금액 (선택)', { exact: true }).fill('10000');
  await actor.press(panel.getByRole('button', { name: '분류 규칙 추가', exact: true }));
  await expect(panel.locator('.rule-row')).toContainText('규칙카페 → 카페');
  await expect(panel.locator('.rule-row')).toContainText('10,000원 이하');
  await observer.restart();
  await openSettings(observer);
  await expect(settingsPanel(observer, '나의 분류 규칙').locator('.rule-row')).toContainText(
    '규칙카페 → 카페',
  );

  // Only the row the rule matches (merchant and at most 10,000원) skips the review.
  const imported = [
    { merchant: '규칙카페 강남', amountWon: 4500 },
    { merchant: '규칙카페 대용량', amountWon: 12000 },
    { merchant: '규칙 없는 가게', amountWon: 3000 },
  ];
  await importTableByHand(actor, {
    rows: imported.map(row => ({ ...row, date: today })),
    issuer: '규칙 카드',
  });
  const [ruled, large, plain] = imported.map(row => importedRow(account.name, row));
  const rows: LedgerRow[] = [{ ...ruled, category: '카페', status: 'confirmed' }, large, plain];
  await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });

  await openSettings(actor);
  await actor.press(panel.locator('.rule-row').getByRole('button', { name: '삭제', exact: true }));
  await expect(panel.locator('.rule-row')).toHaveCount(0);
  const later = { merchant: '규칙카페 역삼', amountWon: 5000 };
  await importTableByHand(actor, { rows: [{ ...later, date: today }], issuer: '규칙 카드' });
  rows.push(importedRow(account.name, later));
  await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });
});

test('[W16] turns the pattern-improvement consent on and off, and the choice holds across reloads and browsers', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const { devices } = await oneAccountTwoBrowsers({ onWeb, openWeb, accounts }, '패턴 동의');
  const { actor, observer } = devices;
  // A reload replaces the page, so the checkbox is looked up again each time.
  const consent = (device: Device) =>
    settingsPanel(device, '소비 패턴 개선 참여').getByLabel('선택적으로 참여하기', {
      exact: true,
    });
  await openSettings(actor);
  await expect(consent(actor)).not.toBeChecked();
  await actor.press(consent(actor));
  await expect(
    actor
      .page()
      .getByRole('status')
      .filter({ hasText: '지금부터 확인하는 분류가 개선에 기여해요.' }),
  ).toBeVisible();

  await actor.restart();
  await openSettings(actor);
  await expect(consent(actor)).toBeChecked();
  await observer.restart();
  await openSettings(observer);
  await expect(consent(observer)).toBeChecked();

  await actor.press(consent(actor));
  await expect(
    actor
      .page()
      .getByRole('status')
      .filter({ hasText: '참여를 철회하고 기존 기여 데이터를 삭제했어요.' }),
  ).toBeVisible();
  await expect(consent(actor)).not.toBeChecked();
  await observer.restart();
  await openSettings(observer);
  await expect(consent(observer)).not.toBeChecked();
});

test('[W17] suggests the category consenting accounts confirmed for the same amount and time band, and it waits for review', async ({
  onWeb,
  openWeb,
  accounts,
  target,
}) => {
  const { account, devices } = await oneAccountTwoBrowsers(
    { onWeb, openWeb, accounts },
    '공통 패턴',
  );
  const { actor } = devices;
  // An amount no other case uses, so only this case's agreeing accounts make the hint.
  const purchase: SyntheticPurchase = {
    merchant: '공통패턴시험점',
    amountWon: 345000 + (test.info().project.name === 'mobile' ? 600 : 300),
    date: seoulToday(),
    time: '12:00',
    category: '카페',
  };
  for (let i = 0; i < patternDonorCount; i++) {
    const donor = await signUpByApi(target.origin, accounts.create(`패턴 기여 ${i + 1}`));
    try {
      await contributePattern(donor, purchase);
    } finally {
      await donor.context.dispose();
    }
  }

  const dialog = await openImport(actor);
  await pasteSource(
    actor,
    csvTable([{ merchant: purchase.merchant, amountWon: purchase.amountWon, date: purchase.date }]),
  );
  await previewTable(actor, { columns: csvColumns, issuer: '패턴 카드', jevSuggestions: false });
  await dialog.locator('.draft').getByLabel('시간', { exact: true }).fill(purchase.time);
  expect(await registerDrafts(actor)).toBe('saved');
  const waiting = importedRow(account.name, purchase);
  await expectLedgerViewsOnBoth(devices, { state: { rows: [waiting] }, viewer: account.name });

  await openTab(actor, '분류 확인');
  const page = actor.page();
  const row = transactionRow(page, purchase.merchant);
  await expect(row).toContainText(
    '비슷한 금액·시간대의 공통 패턴 제안: 카페. 가맹점·구매 품목을 확인한 결과는 아니에요.',
  );
  const category = page.getByRole('combobox', { name: `${purchase.merchant} 분류`, exact: true });
  await expect(category).toHaveValue('기타');
  await actor.press(row.getByRole('button', { name: '카페 제안 선택', exact: true }));
  await expect(category).toHaveValue('카페');
  // Choosing the hint is not confirming it: the server still has 기타.
  await expectLedgerViews(actor, {
    state: { rows: [{ ...waiting, category: '카페' }] },
    viewer: account.name,
  });
  await openTab(actor, '분류 확인');
  await actor.press(page.getByRole('button', { name: `${purchase.merchant} 확인`, exact: true }));
  await expect(page.getByRole('heading', { name: '모두 확인했어요', exact: true })).toBeVisible();
  await expectLedgerViewsOnBoth(devices, {
    state: { rows: [{ ...waiting, category: '카페', status: 'confirmed' }] },
    viewer: account.name,
  });
});

import { openSettingsSection, openTab } from '../../device/helpers/account-screens';
import {
  csvColumns,
  csvTable,
  importTableByHand,
  pasteSource,
  openPreviewRow,
  previewTable,
  registerDrafts,
} from '../../device/helpers/import-screens';
import { openImport, seoulToday, transactionRow } from '../../device/helpers/ledger-screens';
import {
  expectLedgerViews,
  expectLedgerViewsOnBoth,
  importedRow,
  type LedgerRow,
} from '../../device/helpers/ledger-views';
import { contributePattern, signUpByApi, type SyntheticPurchase } from '../helpers/account-api';
import { expect, test } from '../helpers/acceptance-test';
import {
  relabelSharedCategory,
  settingsPanel,
  togglePatternConsent,
} from '../scenarios/categories';
import { neverAgreedOnTwoBrowsers, signUpOnTwoBrowsers } from '../helpers/device-pair';

// Shared categories, personal rules, the pattern-improvement consent and pattern hints, on two browsers.

// The server's floor for a pattern hint: this many agreeing accounts outside the reader's own ledgers.
const patternDonorCount = 10;

test('[W14] a shared category renamed, archived and restored relabels the list and the bars in both browsers', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const account = accounts.create('공통 카테고리');
  await relabelSharedCategory(await signUpOnTwoBrowsers({ onWeb, openWeb }, account), account);
});

test('[W15] a personal rule confirms matching imported rows without review, and deleting it stops it', async ({
  onWeb,
  openWeb,
  accounts,
  target,
  traces,
}) => {
  const account = accounts.create('분류 규칙');
  const devices = await neverAgreedOnTwoBrowsers(
    { onWeb, openWeb, origin: target.origin, traces },
    account,
  );
  const { actor, observer } = devices;
  const today = seoulToday();
  await openSettingsSection(actor, '나의 분류 규칙');
  const panel = settingsPanel(actor, '나의 분류 규칙');
  await panel.getByLabel('가맹점에 포함된 말', { exact: true }).fill('규칙카페');
  await panel.getByRole('combobox', { name: '분류', exact: true }).selectOption('카페');
  await actor.press(panel.locator('summary', { hasText: '더 보기' }));
  await panel.getByLabel('최대 금액 (선택)', { exact: true }).fill('10000');
  await actor.press(panel.getByRole('button', { name: '분류 규칙 추가', exact: true }));
  await expect(panel.locator('.rule-row')).toContainText('규칙카페 → 카페');
  await expect(panel.locator('.rule-row')).toContainText('10,000원 이하');
  await observer.restart();
  await openSettingsSection(observer, '나의 분류 규칙');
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

  await openSettingsSection(actor, '나의 분류 규칙');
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
  const account = accounts.create('패턴 동의');
  await togglePatternConsent(await signUpOnTwoBrowsers({ onWeb, openWeb }, account));
});

test('[W17] suggests the category consenting accounts confirmed for the same amount and time band, and it waits for review', async ({
  onWeb,
  openWeb,
  accounts,
  target,
  traces,
}) => {
  const account = accounts.create('공통 패턴');
  const devices = await neverAgreedOnTwoBrowsers(
    { onWeb, openWeb, origin: target.origin, traces },
    account,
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
    const donor = await signUpByApi(
      { origin: target.origin, traces },
      accounts.create(`패턴 기여 ${i + 1}`),
    );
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
  await previewTable(actor, { columns: csvColumns, issuer: '패턴 카드' });
  await openPreviewRow(actor, dialog.locator('.draft'));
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

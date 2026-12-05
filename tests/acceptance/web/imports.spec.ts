import { openTab } from '../../device/helpers/account-screens';
import type { Device } from '../../device/helpers/devices';
import {
  csvColumns,
  csvTable,
  pasteSource,
  previewTable,
  previewedDrafts,
  registerDrafts,
} from '../../device/helpers/import-screens';
import { importDialog, openImport, seoulToday } from '../../device/helpers/ledger-screens';
import {
  expectLedgerViewsOnBoth,
  importedRow,
  type LedgerRow,
} from '../../device/helpers/ledger-views';
import { expect, test } from '../helpers/acceptance-test';
import { keepImportDraft } from '../scenarios/imports';
import { neverAgreedOnTwoBrowsers, signUpOnTwoBrowsers } from '../helpers/device-pair';
import { jevReadTimeoutMs, readCardText, suggestedRows } from '../helpers/card-text-import';
import {
  cardMessages,
  cardRows,
  cardWorkbook,
  type SyntheticCardRow,
} from '../helpers/synthetic-card-text';

// Imports through the deployment's real Jev: synthetic card text read in sections, category suggestions for a
// table, card statement files, review, duplicates on a second import, and the encrypted import draft.

async function previewCategories(device: Device): Promise<Record<string, string>> {
  const categories = await importDialog(device.page())
    .locator('.draft')
    .evaluateAll(rows =>
      rows.map(row => [
        row.querySelector<HTMLInputElement>('label input:not([type])')?.value ?? '',
        row.querySelector<HTMLSelectElement>('select[aria-label="카테고리"]')?.value ?? '',
      ]),
    );
  return Object.fromEntries(categories);
}

function byMerchant(left: { merchant: string }, right: { merchant: string }): number {
  return left.merchant.localeCompare(right.merchant);
}

test('[W09] Jev reads synthetic card text in sections with exact amounts and suggested categories; the rows wait for review, and the same text again adds nothing', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const account = accounts.create('Jev 원문 읽기');
  const devices = await signUpOnTwoBrowsers({ onWeb, openWeb }, account);
  const { actor } = devices;
  const rows = cardRows(seoulToday());
  const text = cardMessages(rows);

  await readCardText(actor, text, rows.length);
  const drafts = (await previewedDrafts(actor)).toSorted(byMerchant);
  expect(drafts).toEqual(
    rows
      .map(({ merchant, amountWon, date }) => ({ merchant, amountWon, date }))
      .toSorted(byMerchant),
  );
  await expect
    .poll(() => previewCategories(actor), { timeout: jevReadTimeoutMs })
    .toEqual(Object.fromEntries(rows.map(row => [row.merchant, row.category])));
  expect(await registerDrafts(actor)).toBe('saved');
  const pending = suggestedRows(account.name, rows);
  await expectLedgerViewsOnBoth(devices, { state: { rows: pending }, viewer: account.name });

  await openTab(actor, '분류 확인');
  const page = actor.page();
  await actor.press(page.getByRole('button', { name: '제안대로 모두 확인', exact: true }));
  await expect(
    page.getByRole('status').filter({ hasText: '분류를 모두 확인했어요.' }),
  ).toBeVisible();
  const confirmed: LedgerRow[] = pending.map(row => ({ ...row, status: 'confirmed' }));
  await expectLedgerViewsOnBoth(devices, { state: { rows: confirmed }, viewer: account.name });

  // The same messages read again are the same payments: the import links them instead of counting them twice.
  await readCardText(actor, text, rows.length);
  expect(await registerDrafts(actor)).toBe('saved');
  await expect(
    page.getByRole('status').filter({
      hasText: `새 소비 0건을 등록하고 중복 ${rows.length}건은 기존 기록에 연결했어요.`,
    }),
  ).toBeVisible();
  await expectLedgerViewsOnBoth(devices, { state: { rows: confirmed }, viewer: account.name });
});

test('[W10] suggests categories for a pasted table through Jev, and review confirms one changed category and the rest together', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const account = accounts.create('Jev 표 분류');
  const devices = await signUpOnTwoBrowsers({ onWeb, openWeb }, account);
  const { actor } = devices;
  const rows = cardRows(seoulToday());

  await openImport(actor);
  await pasteSource(actor, csvTable(rows));
  await previewTable(actor, { columns: csvColumns, issuer: '표 카드' });
  await expect
    .poll(() => previewCategories(actor), { timeout: jevReadTimeoutMs })
    .toEqual(Object.fromEntries(rows.map(row => [row.merchant, row.category])));
  expect(await registerDrafts(actor)).toBe('saved');
  const [first, ...rest] = suggestedRows(account.name, rows);
  await expectLedgerViewsOnBoth(devices, {
    state: { rows: [first, ...rest] },
    viewer: account.name,
  });

  const page = actor.page();
  await openTab(actor, '분류 확인');
  await page
    .getByRole('combobox', { name: `${first.merchant} 분류`, exact: true })
    .selectOption('기타');
  await actor.press(page.getByRole('button', { name: `${first.merchant} 확인`, exact: true }));
  await expect(page.getByRole('status').filter({ hasText: '분류를 확인했어요.' })).toBeVisible();
  const changed: LedgerRow = { ...first, category: '기타', status: 'confirmed' };
  await expectLedgerViewsOnBoth(devices, {
    state: { rows: [changed, ...rest] },
    viewer: account.name,
  });

  await openTab(actor, '분류 확인');
  await actor.press(page.getByRole('button', { name: '제안대로 모두 확인', exact: true }));
  await expect(page.getByRole('heading', { name: '모두 확인했어요', exact: true })).toBeVisible();
  await expectLedgerViewsOnBoth(devices, {
    state: { rows: [changed, ...rest.map(row => ({ ...row, status: 'confirmed' as const }))] },
    viewer: account.name,
  });
});

test('[W11] keeps an encrypted import draft across a reload, resumes it, and deletes it on request', async ({
  onWeb,
  openWeb,
  accounts,
}) => {
  const account = accounts.create('가져오기 초안');
  await keepImportDraft(await signUpOnTwoBrowsers({ onWeb, openWeb }, account), account);
});

async function expectFilePreview(
  device: Device,
  expected: readonly SyntheticCardRow[],
): Promise<void> {
  expect((await previewedDrafts(device)).toSorted(byMerchant)).toEqual(
    expected
      .map(({ merchant, amountWon, date }) => ({ merchant, amountWon, date }))
      .toSorted(byMerchant),
  );
}

test('[W25] reads card statement files, an XLSX workbook and a CSV file, to their exact rows', async ({
  onWeb,
  openWeb,
  accounts,
  target,
  traces,
}) => {
  const account = accounts.create('명세서 파일');
  const devices = await neverAgreedOnTwoBrowsers(
    { onWeb, openWeb, origin: target.origin, traces },
    account,
  );
  const { actor } = devices;
  const [first, second, third] = cardRows(seoulToday());
  const workbookRows = [first, second];

  const dialog = await openImport(actor);
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'synthetic-card.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: cardWorkbook(workbookRows),
  });
  await expect(
    dialog.getByRole('combobox', { name: '열 제목이 있는 행', exact: true }),
  ).toHaveValue('2');
  await previewTable(actor, { columns: csvColumns, issuer: '엑셀 카드' });
  await expectFilePreview(actor, workbookRows);
  expect(await registerDrafts(actor)).toBe('saved');
  const rows: LedgerRow[] = workbookRows.map(row => importedRow(account.name, row));
  await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });

  const csvDialog = await openImport(actor);
  await csvDialog.locator('input[type=file]').setInputFiles({
    name: 'synthetic-card.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csvTable([third])),
  });
  await expect(csvDialog.getByRole('textbox', { name: '카드 사용 원문', exact: true })).toHaveValue(
    csvTable([third]),
  );
  await previewTable(actor, { columns: csvColumns, issuer: 'CSV 카드' });
  await expectFilePreview(actor, [third]);
  expect(await registerDrafts(actor)).toBe('saved');
  rows.push(importedRow(account.name, third));
  await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });
});

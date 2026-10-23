import { openTab, signIn, signUp } from '../../device/helpers/account-screens';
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
import { jevReadTimeoutMs, readCardText, suggestedRows } from '../helpers/card-text-import';
import {
  cardMessages,
  cardRows,
  cardWorkbook,
  type SyntheticCardRow,
} from '../helpers/synthetic-card-text';

// Imports through the deployment's real Jev: synthetic card text read in sections, category suggestions for a
// table, card statement files, review, duplicates on a second import, and the encrypted import draft.

async function twoBrowsers(
  { onWeb, openWeb }: { onWeb: Device; openWeb: () => Promise<Device> },
  account: { name: string; email: string; password: string },
): Promise<{ actor: Device; observer: Device }> {
  await signUp(onWeb, account);
  const observer = await openWeb();
  await signIn(observer, account);
  return { actor: onWeb, observer };
}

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
  const devices = await twoBrowsers({ onWeb, openWeb }, account);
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
  const devices = await twoBrowsers({ onWeb, openWeb }, account);
  const { actor } = devices;
  const rows = cardRows(seoulToday());

  await openImport(actor);
  await pasteSource(actor, csvTable(rows));
  await previewTable(actor, { columns: csvColumns, issuer: '표 카드', jevSuggestions: true });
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
  const devices = await twoBrowsers({ onWeb, openWeb }, account);
  const { actor } = devices;
  const source = cardMessages(cardRows(seoulToday()));
  const dialog = await openImport(actor);
  await pasteSource(actor, source);
  await actor.press(dialog.getByRole('button', { name: '원문과 확인 내역 보관', exact: true }));
  await expect(
    dialog
      .getByRole('status')
      .filter({ hasText: '원문과 확인 내역을 이 기기에 암호화해 보관했어요.' }),
  ).toBeVisible();
  await actor.press(dialog.getByRole('button', { name: '가져오기 닫기', exact: true }));
  await expectLedgerViewsOnBoth(devices, { state: { rows: [] }, viewer: account.name });

  await actor.restart();
  const resumed = await openImport(actor);
  await actor.press(resumed.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }));
  await expect(resumed.getByRole('textbox', { name: '카드 사용 원문', exact: true })).toHaveValue(
    source,
  );
  await actor.press(resumed.getByRole('button', { name: '가져오기 초안 삭제', exact: true }));
  await expect(
    resumed.getByRole('status').filter({ hasText: '기기의 가져오기 초안을 삭제했어요.' }),
  ).toBeVisible();

  await actor.restart();
  const reopened = await openImport(actor);
  await expect(
    reopened.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }),
  ).toHaveCount(0);
  await actor.press(reopened.getByRole('button', { name: '가져오기 닫기', exact: true }));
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
}) => {
  const account = accounts.create('명세서 파일');
  const devices = await twoBrowsers({ onWeb, openWeb }, account);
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
  await previewTable(actor, { columns: csvColumns, issuer: '엑셀 카드', jevSuggestions: false });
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
  await previewTable(actor, { columns: csvColumns, issuer: 'CSV 카드', jevSuggestions: false });
  await expectFilePreview(actor, [third]);
  expect(await registerDrafts(actor)).toBe('saved');
  rows.push(importedRow(account.name, third));
  await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });
});

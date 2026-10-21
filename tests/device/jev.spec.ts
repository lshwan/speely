import { expect } from '@playwright/test';
import { openTab, sharedAccount } from './helpers/account-screens';
import { devicesFor, startingDevices, type Device } from './helpers/devices';
import {
  csvColumns,
  csvTable,
  pasteSource,
  previewTable,
  registerDrafts,
  requestTablePreview,
  tableReview,
  type DraftRow,
} from './helpers/import-screens';
import { importDialog, openImport, seoulToday } from './helpers/ledger-screens';
import { expectLedgerViewsOnBoth, importedRow } from './helpers/ledger-views';
import { test } from './helpers/phone-session';
import { jevMerchantsToday, spendJevQuota } from './helpers/test-ledger';
import { jevAccountDailyRequestLimit } from '../../server/model/jev-client';

// Jev category suggestions through the suite server, which holds the real key, started on either device. Synthetic merchants only.

const date = seoulToday();

// Well-known chains whose category is not in doubt, so a wrong answer is a real regression.
const knownMerchants: ReadonlyArray<DraftRow & { category: string }> = [
  { merchant: '스타벅스 강남역점', amountWon: 5600, date, category: '카페' },
  { merchant: '카카오T 택시', amountWon: 13400, date, category: '교통' },
  { merchant: 'CGV 용산아이파크몰', amountWon: 15000, date, category: '문화' },
];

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

const expectedCategories = Object.fromEntries(
  knownMerchants.map(row => [row.merchant, row.category]),
);

test.beforeEach(() => {
  if (!process.env.TYPESAFE_API_KEY)
    throw new Error(
      'jev.spec.ts runs Jev for real: start npm run test:device with TYPESAFE_API_KEY in the environment',
    );
});

for (const startedOn of startingDevices) {
  test(`suggests categories for a previewed table through the backend; the rows count under them and wait in review (started on the ${startedOn})`, async ({
    onPhone,
    onWeb,
    phone,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const { actor } = devices;
    const account = await sharedAccount(devices, 'Jev 표 분류');
    await openImport(actor);
    await pasteSource(actor, csvTable(knownMerchants));
    await previewTable(actor, { columns: csvColumns, issuer: 'Jev 카드', jevSuggestions: true });
    expect(await previewCategories(actor)).toEqual(expectedCategories);
    expect(jevMerchantsToday(phone.settings.databasePath, account.email)).toBe(
      knownMerchants.length,
    );
    expect(await registerDrafts(actor)).toBe('saved');
    const rows = knownMerchants.map(row => ({
      ...importedRow(account.name, row),
      category: row.category,
    }));
    await expectLedgerViewsOnBoth(devices, { state: { rows }, viewer: account.name });

    await openTab(actor, '분류 확인');
    for (const row of knownMerchants)
      await expect(
        actor.page().getByRole('combobox', { name: `${row.merchant} 분류`, exact: true }),
      ).toHaveValue(row.category);
  });

  test(`asks Jev again for a preview that started without suggestions (started on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const { actor } = devices;
    const account = await sharedAccount(devices, 'Jev 다시 제안');
    const dialog = await openImport(actor);
    await pasteSource(actor, csvTable(knownMerchants));
    await previewTable(actor, { columns: csvColumns, issuer: 'Jev 카드', jevSuggestions: false });
    expect(Object.values(await previewCategories(actor))).toEqual(knownMerchants.map(() => '기타'));

    await actor.press(dialog.getByRole('button', { name: 'Jev로 분류 다시 제안', exact: true }));
    await expect
      .poll(() => previewCategories(actor), { timeout: 60000 })
      .toEqual(expectedCategories);
    await actor.press(dialog.getByRole('button', { name: '가져오기 닫기', exact: true }));
    // A preview is not a record: closing it leaves the ledger empty everywhere.
    await expectLedgerViewsOnBoth(devices, { state: { rows: [] }, viewer: account.name });
  });

  test(`stops a running suggestion on request and keeps the selected rows (started on the ${startedOn})`, async ({
    onPhone,
    onWeb,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const { actor } = devices;
    const account = await sharedAccount(devices, 'Jev 중지');
    // Enough merchants that the first batch of ten is still with Jev when the stop is pressed.
    const rows = Array.from({ length: 12 }, (_, index) => ({
      merchant: `중지 시험 가게 ${index + 1}호점`,
      amountWon: 1000 + index,
      date,
    }));
    await openImport(actor);
    await pasteSource(actor, csvTable(rows));
    await requestTablePreview(actor, {
      columns: csvColumns,
      issuer: 'Jev 카드',
      jevSuggestions: true,
    });

    const review = tableReview(actor);
    await actor.press(review.getByRole('button', { name: '분류 제안 중지', exact: true }));
    await expect(review.getByRole('status')).toHaveText(
      '분류 제안을 중지했어요. 선택한 내역은 유지됩니다.',
      { timeout: 60000 },
    );
    await expect(importDialog(actor.page()).locator('.draft')).toHaveCount(0);
    await expect(
      review.getByText(`${rows.length}개 선택 · 0개 제외`, { exact: true }),
    ).toBeVisible();
    await actor.press(
      importDialog(actor.page()).getByRole('button', { name: '가져오기 닫기', exact: true }),
    );
    await expectLedgerViewsOnBoth(devices, { state: { rows: [] }, viewer: account.name });
  });

  test(`refuses suggestions past the daily quota, and the import goes on without them (started on the ${startedOn})`, async ({
    onPhone,
    onWeb,
    phone,
  }) => {
    const devices = devicesFor(startedOn, { onPhone, onWeb });
    const { actor } = devices;
    const account = await sharedAccount(devices, 'Jev 한도');
    spendJevQuota(phone.settings.databasePath, {
      email: account.email,
      merchants: jevAccountDailyRequestLimit - 1,
    });

    await openImport(actor);
    await pasteSource(actor, csvTable(knownMerchants));
    await requestTablePreview(actor, {
      columns: csvColumns,
      issuer: 'Jev 카드',
      jevSuggestions: true,
    });
    const review = tableReview(actor);
    await expect(review.getByRole('status')).toHaveText(
      '오늘의 Jev 사용 한도에 도달했어요. 직접 입력하거나 내일 다시 시도하세요.',
      { timeout: 60000 },
    );
    expect(jevMerchantsToday(phone.settings.databasePath, account.email)).toBe(
      jevAccountDailyRequestLimit - 1,
    );

    await previewTable(actor, { columns: csvColumns, issuer: 'Jev 카드', jevSuggestions: false });
    expect(await registerDrafts(actor)).toBe('saved');
    await expectLedgerViewsOnBoth(devices, {
      state: { rows: knownMerchants.map(row => importedRow(account.name, row)) },
      viewer: account.name,
    });
  });
}

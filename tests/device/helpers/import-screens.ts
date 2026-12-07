import { expect, type Locator } from '@playwright/test';
import type { Device } from './devices';
import { importDialog, openImport } from './ledger-screens';

/** Table columns as the app numbers them in its selects: 1 is the first column. */
export type TableColumns = { merchantColumn: number; amountColumn: number; dateColumn: number };

export type DraftRow = { merchant: string; amountWon: number; date: string };

/** The columns of csvTable. */
export const csvColumns: TableColumns = Object.freeze({
  dateColumn: 1,
  merchantColumn: 2,
  amountColumn: 3,
});

/** A synthetic card table as the app's paste box takes it. */
export function csvTable(rows: readonly DraftRow[]): string {
  return [
    '이용일,가맹점,이용금액',
    ...rows.map(row => `${row.date},${row.merchant},${row.amountWon}`),
  ].join('\n');
}

const previewTimeoutMs = 60000;

/** Tick or untick a checkbox and make sure it now says so. */
async function setCheckbox(
  device: Device,
  { checkbox, checked }: { checkbox: Locator; checked: boolean },
): Promise<void> {
  if ((await checkbox.isChecked()) !== checked) await device.press(checkbox);
  await expect(checkbox).toBeChecked({ checked });
}

export async function pasteSource(device: Device, text: string): Promise<void> {
  await importDialog(device.page())
    .getByRole('textbox', { name: '카드 사용 원문', exact: true })
    .fill(text);
}

async function chooseColumns(review: Locator, columns: TableColumns): Promise<void> {
  const selects: ReadonlyArray<{ label: string; column: number }> = [
    { label: '가맹점 열', column: columns.merchantColumn },
    { label: '이용금액 열', column: columns.amountColumn },
    { label: '거래 날짜 열', column: columns.dateColumn },
  ];

  for (const { label, column } of selects) {
    const select = review.getByRole('combobox', { name: label, exact: true });
    await select.selectOption(String(column));
    await expect(select).toHaveValue(String(column));
  }
}

export type TablePreviewRequest = {
  columns: TableColumns;
  issuer: string;
};

export function tableReview(device: Device): Locator {
  return importDialog(device.page()).getByRole('region', { name: '표 구조 확인', exact: true });
}

/** Map the open source's table by hand, select every readable row as purchases, and ask for the preview. */
export async function requestTablePreview(
  device: Device,
  { columns, issuer }: TablePreviewRequest,
): Promise<void> {
  const dialog = importDialog(device.page());
  const review = tableReview(device);
  if (!(await review.isVisible()))
    await device.press(dialog.getByRole('button', { name: '표 구조 확인', exact: true }));

  await chooseColumns(review, columns);
  await device.press(review.getByRole('button', { name: '다음', exact: true }));
  await device.press(
    review.getByRole('button', { name: '날짜·금액을 읽을 수 있는 행 선택', exact: true }),
  );
  await device.press(review.getByRole('button', { name: '다음', exact: true }));
  await review.getByLabel('이 표의 카드사', { exact: true }).fill(issuer);
  await review
    .getByRole('combobox', { name: '선택한 행의 거래 종류', exact: true })
    .selectOption('purchase');
  await setCheckbox(device, {
    checkbox: review.getByLabel(
      '선택·제외한 행, 이용금액, 날짜, 원화 및 거래 종류·할부개월을 확인했습니다.',
      { exact: true },
    ),
    checked: true,
  });
  await device.press(
    review.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }),
  );
}

export async function previewTable(device: Device, request: TablePreviewRequest): Promise<void> {
  await requestTablePreview(device, request);
  await expect(importDialog(device.page()).locator('.draft').first()).toBeVisible({
    timeout: previewTimeoutMs,
  });
}

/** The preview rows as the phone shows them, read from their fields, folded or open; the amount field groups by thousands. */
export async function previewedDrafts(device: Device): Promise<DraftRow[]> {
  return importDialog(device.page())
    .locator('.draft')
    .evaluateAll(rows =>
      rows.map(row => ({
        merchant: row.querySelector<HTMLInputElement>('label input:not([type])')?.value ?? '',
        amountWon: Number(
          row.querySelector<HTMLInputElement>('.amount-field input')?.value.replace(/,/g, ''),
        ),
        date: row.querySelector<HTMLInputElement>('input[type=date]')?.value ?? '',
      })),
    );
}

type RegisterOutcome = 'saved' | 'duplicate-review' | 'refused' | 'pending';

/** Register every previewed row and wait for the dialog to close or ask about duplicates; a refusal fails with its message. */
export async function registerDrafts(device: Device): Promise<'saved' | 'duplicate-review'> {
  const dialog = importDialog(device.page());
  const count = await dialog.locator('.draft').count();
  const register = dialog.getByRole('button', { name: `확인한 내역 ${count}건 등록`, exact: true });
  await device.press(register);

  const duplicateReview = dialog.getByRole('heading', {
    name: '같은 결제인지 확인하세요',
    exact: true,
  });
  // The press clears the dialog's previous error, so an alert shown once the button is free again is this press's.
  // The dialog's own error, or the preview's save error and rows to fix; a stored-draft alert can show alongside.
  const refusal = dialog.locator('p.error[role=alert], .drafts [role=alert]');
  const rowsToFix = dialog.locator('.draft-problem');
  const outcomeNow = async (): Promise<RegisterOutcome> => {
    if (await duplicateReview.isVisible()) return 'duplicate-review';
    if (!(await dialog.isVisible())) return 'saved';
    if ((await refusal.first().isVisible()) && (await register.isEnabled())) return 'refused';
    return 'pending';
  };
  await expect.poll(outcomeNow, { timeout: previewTimeoutMs }).not.toBe('pending');

  const outcome = await outcomeNow();
  switch (outcome) {
    case 'saved':
    case 'duplicate-review':
      return outcome;
    case 'refused':
    case 'pending':
      throw new Error(
        `The import dialog did not register its ${count} rows: ${[...(await refusal.allTextContents()), ...(await rowsToFix.allTextContents())].join(' ') || outcome}`,
      );
    default: {
      const unknownOutcome: never = outcome;
      throw new Error(`Unknown register outcome ${String(unknownOutcome)}`);
    }
  }
}

/**
 * Import a synthetic table mapped by hand and check the preview shows exactly these rows. Rows start as 기타
 * only for an account that never agreed to category suggestions; an agreeing one asks Jev.
 */
export async function importTableByHand(
  device: Device,
  { rows, issuer }: { rows: readonly DraftRow[]; issuer: string },
): Promise<void> {
  await openImport(device);
  await pasteSource(device, csvTable(rows));
  await previewTable(device, { columns: csvColumns, issuer });
  const byMerchant = (left: DraftRow, right: DraftRow) =>
    left.merchant.localeCompare(right.merchant);
  expect((await previewedDrafts(device)).toSorted(byMerchant)).toEqual(rows.toSorted(byMerchant));
  expect(await registerDrafts(device)).toBe('saved');
}

/** Opens a compact preview row's fields, unless they are already open. */
export async function openPreviewRow(device: Device, row: Locator): Promise<void> {
  const summary = row.locator('.draft-summary');
  if ((await summary.getAttribute('aria-expanded')) !== 'true') await device.press(summary);
  await expect(summary).toHaveAttribute('aria-expanded', 'true');
}

import { expect } from '@playwright/test';
import type { Device } from '../../device/helpers/devices';
import { pasteSource } from '../../device/helpers/import-screens';
import { openImport } from '../../device/helpers/ledger-screens';
import { importedRow, type LedgerRow } from '../../device/helpers/ledger-views';
import type { SyntheticCardRow } from './synthetic-card-text';

/** How long the deployment's real Jev may take to read card text or suggest categories. */
export const jevReadTimeoutMs = 120000;

/** Read card text with Jev, as the import dialog does, and wait for every row it holds. */
export async function readCardText(device: Device, text: string, rowCount: number): Promise<void> {
  const dialog = await openImport(device);
  await expect(dialog.getByText('Jev 분류를 사용하면', { exact: false })).toBeVisible();
  await pasteSource(device, text);
  const suggest = dialog.getByLabel('읽은 뒤 Jev로 분류 제안 받기', { exact: true });
  if (!(await suggest.isChecked())) await device.press(suggest);
  await device.press(dialog.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }));
  await expect(dialog.locator('.draft')).toHaveCount(rowCount, { timeout: jevReadTimeoutMs });
}

/** The ledger rows an import of these payments leaves waiting for review, with Jev's categories. */
export function suggestedRows(recorder: string, rows: readonly SyntheticCardRow[]): LedgerRow[] {
  return rows.map(row => ({ ...importedRow(recorder, row), category: row.category }));
}

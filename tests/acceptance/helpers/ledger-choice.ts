import { expect } from '@playwright/test';
import type { Device } from '../../device/helpers/devices';

/** Choose a ledger in whichever picker the layout shows: the sidebar's on a wide screen, the mobile one otherwise. */
export async function chooseLedger(device: Device, groupId: string): Promise<void> {
  const picker = device
    .page()
    .getByRole('combobox', { name: /^(모바일 )?가계부 선택$/ })
    .filter({ visible: true })
    .first();
  await picker.selectOption(groupId);
  await expect(picker).toHaveValue(groupId);
}

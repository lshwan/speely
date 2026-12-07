import { expect, type Locator } from '@playwright/test';
import { z } from 'zod';
import { openTab } from './account-screens';
import type { Device } from './devices';

const accountSummarySchema = z.object({
  user: z.object({ id: z.string() }),
  groups: z.array(z.object({ id: z.string(), ownerId: z.string() })),
});

export type AccountSummary = z.infer<typeof accountSummarySchema>;

/** The signed-in web account's id and ledgers, as the app reads them. */
export async function webAccountSummary(device: Device): Promise<AccountSummary> {
  return accountSummarySchema.parse(await (await device.page().request.get('/api/me')).json());
}

export async function createInvite(device: Device): Promise<string> {
  await openTab(device, '함께 쓰기');
  await device.press(device.page().getByRole('button', { name: '초대 코드 만들기', exact: true }));
  const code = device
    .page()
    .getByRole('textbox', { name: '초대 코드', exact: true })
    .and(device.page().locator('[readonly]'));
  await expect(code).not.toHaveValue('');
  return code.inputValue();
}

export async function submitInvite(device: Device, token: string): Promise<void> {
  await openTab(device, '함께 쓰기');
  const page = device.page();
  await device.press(page.getByRole('button', { name: '초대 코드로 참여', exact: true }));
  await page.locator('input[name=token]').fill(token);
  await device.press(page.getByRole('button', { name: '함께 쓰기 시작', exact: true }));
}

/** Join with an invite code and wait for the app to confirm it. */
export async function joinLedger(device: Device, token: string): Promise<void> {
  await submitInvite(device, token);
  await expect(device.page().getByRole('status').filter({ hasText: '참여했어요.' })).toBeVisible();
}

/** The id of the ledger the web account owns, read through the web device's session. */
export async function ownedLedgerId(web: Device): Promise<string> {
  const summary = await webAccountSummary(web);
  const owned = summary.groups.find(group => group.ownerId === summary.user.id);
  if (!owned) throw new Error('the web account owns no ledger');
  return owned.id;
}

/** The id of the ledger another account shares with the web account. */
export async function joinedLedgerId(web: Device): Promise<string> {
  const summary = await webAccountSummary(web);
  const joined = summary.groups.find(group => group.ownerId !== summary.user.id);
  if (!joined) throw new Error('the web account has joined no ledger');
  return joined.id;
}

/** The ledger picker: the phone's mobile one or the web's sidebar one. */
export function ledgerPicker(device: Device): Locator {
  const name = device.name === 'phone' ? '모바일 가계부 선택' : '가계부 선택';
  return device.page().getByRole('combobox', { name, exact: true });
}

export async function selectLedger(device: Device, groupId: string): Promise<void> {
  await ledgerPicker(device).selectOption(groupId);
}

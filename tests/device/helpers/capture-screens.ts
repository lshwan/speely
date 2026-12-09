import { expect, type Locator, type Page } from '@playwright/test';
import { openSettingsSection } from './account-screens';
import type { Device } from './devices';
import { importDialog, wonText } from './ledger-screens';
import { previewedDrafts, type DraftRow } from './import-screens';

// A Jev read of one short notification, through the suite server, after the reader's next 10-second tick.
const readTimeoutMs = 120000;
const captureTimeoutMs = 60000;
const statusTimeoutMs = 30000;

/** The settings screen's "문자·앱 알림 가져오기" panel. */
export function capturePanel(page: Page): Locator {
  return page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '문자·앱 알림 가져오기', exact: true }) });
}

export async function openCapturePanel(device: Device): Promise<Locator> {
  await openSettingsSection(device, '문자·앱 알림 가져오기');
  const panel = capturePanel(device.page());
  await expect(panel).toBeVisible();
  return panel;
}

/** The device inbox's rows: captured messages waiting to be read and confirmed. */
function inboxRows(page: Page): Locator {
  return capturePanel(page).locator('.rule-row');
}

/** The inbox row whose message carries this amount, as the card wrote it. */
export function inboxRow(page: Page, amountWon: number): Locator {
  return inboxRows(page).filter({ hasText: wonText(amountWon) });
}

/** Reload the inbox until it holds exactly these amounts, each once. */
export async function expectInbox(device: Device, amountsWon: readonly number[]): Promise<void> {
  const page = device.page();
  await expect(async () => {
    await device.press(capturePanel(page).getByRole('button', { name: '새로고침', exact: true }));
    await expect(inboxRows(page)).toHaveCount(amountsWon.length, { timeout: 1000 });
    for (const amountWon of amountsWon)
      await expect(inboxRow(page, amountWon)).toHaveCount(1, { timeout: 1000 });
  }).toPass({ timeout: captureTimeoutMs });
}

export async function setCaptureOption(
  device: Device,
  {
    name,
    checked,
  }: { name: '새 결제 알림 모으기' | '앱을 보고 있을 때 자동으로 읽기'; checked: boolean },
): Promise<void> {
  const option = capturePanel(device.page()).getByRole('checkbox', { name, exact: true });
  if ((await option.isChecked()) !== checked) await device.press(option);
  await expect(option).toBeChecked({ checked });
}

/** Press 수집 설정 저장; the caller handles any system screen it opens. */
export async function saveCaptureSettings(device: Device): Promise<void> {
  await device.press(
    capturePanel(device.page()).getByRole('button', { name: '수집 설정 저장', exact: true }),
  );
}

/** Ask the app to read Android's permission state again until the panel shows this line. */
export async function expectPermissionLine(
  device: Device,
  { check, line }: { check: '알림 접근 상태 확인' | '문자 권한 상태 확인'; line: string },
): Promise<void> {
  const panel = capturePanel(device.page());
  await expect(async () => {
    await device.press(panel.getByRole('button', { name: check, exact: true }));
    await expect(panel.getByText(line, { exact: true })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: statusTimeoutMs });
}

/** Wait for the reader to finish this row with Jev, open the result, and return the rows it read. */
export async function openReadResult(device: Device, amountWon: number): Promise<DraftRow[]> {
  const page = device.page();
  const read = inboxRow(page, amountWon).getByRole('button', {
    name: '읽은 결과 확인',
    exact: true,
  });
  await expect(async () => {
    await device.press(capturePanel(page).getByRole('button', { name: '새로고침', exact: true }));
    await expect(read).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: readTimeoutMs });
  await device.press(read);
  await expect(importDialog(page).locator('.draft').first()).toBeVisible({
    timeout: statusTimeoutMs,
  });
  return previewedDrafts(device);
}

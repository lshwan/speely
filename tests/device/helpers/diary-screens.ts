import { expect, type Locator } from '@playwright/test';
import { openTab } from './account-screens';
import type { Device } from './devices';
import { dismissNotice } from './ledger-screens';

export type Theme = 'paper' | 'peach' | 'sage' | 'midnight';

export async function startEditing(device: Device): Promise<void> {
  await openTab(device, '나의 다이어리');
  await dismissNotice(device);
  // The editor stays open after a save.
  const closeEditor = device.page().getByRole('button', { name: '편집 닫기', exact: true });
  if (!(await closeEditor.isVisible()))
    await device.press(device.page().getByRole('button', { name: '다이어리 꾸미기', exact: true }));
  await expect(closeEditor).toBeVisible();
}

export async function chooseTheme(device: Device, theme: Theme): Promise<void> {
  await device.page().getByRole('combobox', { name: '테마', exact: true }).selectOption(theme);
}

/** Press the heading's save button and wait for the save notice. */
export async function saveDiary(device: Device): Promise<void> {
  const page = device.page();
  await device.press(page.getByRole('button', { name: /^(변경 저장|저장하기)$/ }));
  await expect(
    page.getByRole('status').filter({ hasText: '다이어리를 저장했어요.' }),
  ).toBeVisible();
}

/** Add a widget from the toolbar, name it and fill its own field in the inspector, then close the inspector. */
export async function addWidget(
  device: Device,
  { kind, title, field }: { kind: string; title: string; field: { label: string; value: string } },
): Promise<void> {
  const page = device.page();
  await page
    .getByRole('combobox', { name: '요소 추가', exact: true })
    .selectOption({ label: kind });
  // New widgets start as 새로운 기록.
  await device.press(page.getByRole('button', { name: '새로운 기록 편집', exact: true }).last());
  const inspector = page.locator('.inspector');
  await inspector.getByLabel('제목', { exact: true }).fill(title);
  await inspector.getByLabel(field.label, { exact: true }).fill(field.value);
  // On the phone the inspector is a sheet over the lower diary.
  await device.press(inspector.getByRole('button', { name: '요소 편집 닫기', exact: true }));
}

/** Add a budget widget and save the diary. */
export async function addBudget(device: Device, budgetWon: number): Promise<void> {
  await startEditing(device);
  await addWidget(device, {
    kind: '예산',
    title: '이번 달 예산',
    field: { label: '예산', value: String(budgetWon) },
  });
  await saveDiary(device);
}

export function widget(device: Device, title: string): Locator {
  const page = device.page();
  return page
    .locator('.widget')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) });
}

import { expect, type Locator } from '@playwright/test';
import { openTab } from './account-screens';
import type { Device } from './devices';
import type { Dashboard } from '../../../domain/contracts';
import { fontNames, themeNames } from '../../../domain/design-labels';
import { dismissNotice } from './ledger-screens';

export type Theme = Dashboard['theme'];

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
  await device.page().getByRole('radio', { name: themeNames[theme], exact: true }).check();
}

/** A request the on-device model turns into a design: a theme, a font and a title. */
export const designRequest = '복숭아 테마와 손글씨 글꼴로 바꾸고 제목을 봄 소비 다이어리로 해 줘';
const designApplied = '디자인을 만들었어요. 확인하고 저장하세요.';

/** What the open editor shows of a design. */
export type ShownDesign = { theme: Dashboard['theme']; font: Dashboard['font']; title: string };

/** Ask the on-device model for a design from the open editor; the first request downloads the model. */
export async function requestDesign(device: Device, request: string): Promise<void> {
  const page = device.page();

  // A banner left by an earlier failure would read as this request's failure.
  const closeError = page.getByRole('button', { name: '오류 닫기', exact: true });
  for (let i = await closeError.count(); i > 0; i--) await device.press(closeError.first());
  await expect(closeError).toHaveCount(0);

  await page.getByRole('textbox', { name: '원하는 다이어리 디자인', exact: true }).fill(request);
  await device.press(page.getByRole('button', { name: '디자인 생성', exact: true }));
}

/** Wait until the device has applied the design it generated, ready to review and save; an error banner fails at once. */
export async function expectDesignApplied(device: Device, timeoutMs: number): Promise<void> {
  const page = device.page();
  const applied = page.getByRole('status').filter({ hasText: designApplied });
  const failed = page
    .getByRole('alert')
    .filter({ has: page.getByRole('button', { name: '오류 닫기', exact: true }) });

  await expect(applied.or(failed).first()).toBeVisible({ timeout: timeoutMs });
  expect(await failed.allTextContents(), 'the app showed an error instead of the design').toEqual(
    [],
  );
}

/** The open editor shows this design. */
export async function expectDesignShown(device: Device, design: ShownDesign): Promise<void> {
  const page = device.page();
  await expect(
    page.getByRole('radio', { name: themeNames[design.theme], exact: true }),
  ).toBeChecked();
  await expect(
    page.getByRole('radio', { name: fontNames[design.font], exact: true }),
  ).toBeChecked();
  await expect(page.getByRole('heading', { level: 1, name: design.title })).toBeVisible();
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

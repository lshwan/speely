import { expect, type Locator, type Page } from '@playwright/test';
import type { Category, WidgetPeriod } from './ledger-views';
import { openAppPage } from './ledger-views';
import { openSettingsSection } from './settings';
import { bulkConfirmUndoWindowMs } from '../../../app/ledger/bulk-confirm-hold';

const bulkConfirmSaveTimeoutMs = 10000;

export type ManualRecord = {
  merchant: string;
  amountWon: number;
  category: Category | { shared: string };
  date?: string;
};

function categoryOption(category: ManualRecord['category']): string | { label: string } {
  return typeof category === 'string' ? category : { label: category.shared };
}

async function openManualRecord(page: Page): Promise<void> {
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  await page.getByRole('button', { name: '직접 기록', exact: true }).click();
}

/** Opens the manual form's 더 보기 fields unless they already show. */
export async function showMoreFields(page: Page): Promise<void> {
  const more = page.getByRole('dialog').locator('details.more-fields');
  if ((await more.getAttribute('open')) === null) await more.locator('summary').click();
}

async function fillRecord(
  page: Page,
  { merchant, amountWon, date }: Omit<ManualRecord, 'category'>,
): Promise<void> {
  await page.getByLabel('어디에서', { exact: true }).fill(merchant);
  await page.getByLabel('카드·결제 수단', { exact: true }).fill('시험카드');
  await page.getByLabel('금액', { exact: true }).fill(String(amountWon));
  if (date) await page.getByLabel('날짜', { exact: true }).fill(date);
}

async function saveRecord(page: Page): Promise<void> {
  await page.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

export async function recordManually(page: Page, record: ManualRecord): Promise<void> {
  await openManualRecord(page);
  await fillRecord(page, record);
  await page
    .getByRole('combobox', { name: '카테고리', exact: true })
    .selectOption(categoryOption(record.category));
  await saveRecord(page);
}

/** Records a refund linked to the viewer's purchase at `merchant`; it takes that purchase's category and people. */
export async function recordRefund(
  page: Page,
  { merchant, amountWon }: { merchant: string; amountWon: number },
): Promise<void> {
  await openManualRecord(page);
  await fillRecord(page, { merchant, amountWon });
  await showMoreFields(page);
  await page.getByRole('combobox', { name: '거래 종류', exact: true }).selectOption('refund');
  const link = page.getByRole('combobox', { name: '원 결제 연결', exact: true });
  const original = link.locator('option', { hasText: merchant }).first();
  await link.selectOption((await original.getAttribute('value')) ?? '');
  await saveRecord(page);
}

export async function openSettings(page: Page): Promise<void> {
  await openAppPage(page, 'settings');
}

export async function confirmReview(
  page: Page,
  merchant: string,
  category?: Category | { shared: string },
): Promise<void> {
  await openAppPage(page, 'review');
  if (category)
    await page
      .getByRole('combobox', { name: `${merchant} 분류`, exact: true })
      .selectOption(categoryOption(category));
  await page.getByRole('button', { name: `${merchant} 확인`, exact: true }).click();
  await expect(page.getByRole('button', { name: `${merchant} 확인`, exact: true })).toHaveCount(0);
}

/** Presses 제안대로 모두 확인 on 분류 확인 and waits out the undo window until the server has the confirms. */
export async function confirmAllSuggested(page: Page): Promise<void> {
  await page.getByRole('button', { name: '제안대로 모두 확인', exact: true }).click();
  await expect(page.getByRole('heading', { name: '모두 확인했어요', exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: '분류를 모두 확인했어요.' })).toBeVisible(
    {
      timeout: bulkConfirmUndoWindowMs + bulkConfirmSaveTimeoutMs,
    },
  );
}

/** Sets the card holder and spender on the viewer's own row from 소비 내역; null clears to 미확인. */
export async function editPeople(
  page: Page,
  merchant: string,
  { cardHolder, spender }: { cardHolder: string | null; spender: string | null },
): Promise<void> {
  await openAppPage(page, 'transactions');
  const row = page
    .locator('.transaction')
    .filter({ has: page.getByText(merchant, { exact: true }) });
  await row.getByLabel(`${merchant} 사람 정보 수정`, { exact: true }).click();
  await row
    .getByRole('combobox', { name: `${merchant} 카드 소유자`, exact: true })
    .selectOption(cardHolder === null ? '' : { label: cardHolder });
  await row
    .getByRole('combobox', { name: `${merchant} 실제 소비자`, exact: true })
    .selectOption(spender === null ? '' : { label: spender });
  await row.getByRole('button', { name: '사람 정보 저장', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('사람 정보를 저장했어요');
}

function sharedCategoryRow(page: Page, name: string): Locator {
  return page
    .locator('.group-category-row')
    .filter({ has: page.getByLabel(`${name} 이름`, { exact: true }) });
}

export async function renameSharedCategory(page: Page, from: string, to: string): Promise<void> {
  await openSettingsSection(page, '함께 쓰는 카테고리');
  const row = sharedCategoryRow(page, from);
  await row.getByLabel(`${from} 이름`, { exact: true }).fill(to);
  await row.getByRole('button', { name: '이름 저장', exact: true }).click();
  await expect(page.getByLabel(`${to} 이름`, { exact: true })).toBeVisible();
}

async function toggleSharedCategory(
  page: Page,
  name: string,
  { press, then }: { press: '보관' | '다시 사용'; then: '보관' | '다시 사용' },
): Promise<void> {
  await openSettingsSection(page, '함께 쓰는 카테고리');
  const row = sharedCategoryRow(page, name);
  await row.getByRole('button', { name: press, exact: true }).click();
  await expect(row.getByRole('button', { name: then, exact: true })).toBeVisible();
}

export async function archiveSharedCategory(page: Page, name: string): Promise<void> {
  await toggleSharedCategory(page, name, { press: '보관', then: '다시 사용' });
}

export async function restoreSharedCategory(page: Page, name: string): Promise<void> {
  await toggleSharedCategory(page, name, { press: '다시 사용', then: '보관' });
}

export type WidgetEdit = {
  title?: string;
  period?: WidgetPeriod;
  merchant?: string;
  recorder?: string;
  cardHolder?: string;
  spender?: string;
  category?: Category | { shared: string };
  budgetWon?: number;
  measure?: '합계' | '건수';
  receiptRows?: number;
  receiptTotal?: '기간 전체' | '보이는 줄만';
};

async function selectPeriod(inspector: Locator, period: WidgetPeriod): Promise<void> {
  if (typeof period === 'string') {
    await inspector.getByRole('combobox', { name: '소비 기간', exact: true }).selectOption(period);
    return;
  }

  await inspector.getByRole('combobox', { name: '소비 기간', exact: true }).selectOption('custom');
  // The end date is set first so the start date never passes it, which the app would ignore.
  await inspector.getByLabel('종료일', { exact: true }).fill(period.to);
  await inspector.getByLabel('시작일', { exact: true }).fill(period.from);
  await inspector.getByLabel('종료일', { exact: true }).fill(period.to);
}

/** Opens one widget in the diary editor and applies `edit`; the diary stays unsaved until saveDiary. */
export async function editWidget(page: Page, title: string, edit: WidgetEdit): Promise<void> {
  await openAppPage(page, 'dashboard');
  const designButton = page.getByRole('button', { name: '다이어리 꾸미기', exact: true });
  if (await designButton.isVisible()) await designButton.click();
  await page.getByRole('button', { name: `${title} 편집`, exact: true }).click();
  const inspector = page.locator('.inspector');

  if (edit.title !== undefined)
    await inspector.getByLabel('제목', { exact: true }).fill(edit.title);
  if (edit.period !== undefined) await selectPeriod(inspector, edit.period);
  if (edit.merchant !== undefined)
    await inspector.getByLabel('가맹점에 포함된 말', { exact: true }).fill(edit.merchant);
  if (edit.recorder !== undefined)
    await inspector
      .getByRole('combobox', { name: '기록한 사람', exact: true })
      .selectOption({ label: edit.recorder });
  if (edit.cardHolder !== undefined)
    await inspector
      .getByRole('combobox', { name: '조회할 카드 소유자', exact: true })
      .selectOption({ label: edit.cardHolder });
  if (edit.spender !== undefined)
    await inspector
      .getByRole('combobox', { name: '조회할 실제 소비자', exact: true })
      .selectOption({ label: edit.spender });
  if (edit.category !== undefined)
    await inspector
      .getByRole('combobox', { name: '카테고리', exact: true })
      .selectOption(categoryOption(edit.category));
  if (edit.budgetWon !== undefined)
    await inspector.getByLabel('예산', { exact: true }).fill(String(edit.budgetWon));
  if (edit.measure !== undefined)
    await inspector
      .getByRole('combobox', { name: '보여줄 값', exact: true })
      .selectOption({ label: edit.measure });
  if (edit.receiptRows !== undefined)
    await inspector.getByLabel('보여줄 줄 수', { exact: true }).fill(String(edit.receiptRows));
  if (edit.receiptTotal !== undefined)
    await inspector
      .getByRole('combobox', { name: '아래 합계', exact: true })
      .selectOption({ label: edit.receiptTotal });
}

/** Adds a widget of `kind` (the editor's Korean name) at the end of the diary, titled 새로운 기록. */
export async function addWidget(
  page: Page,
  kindName: '합계' | '차트' | '달력' | '영수증' | '예산' | '메모' | '스티커',
): Promise<void> {
  await openAppPage(page, 'dashboard');
  const designButton = page.getByRole('button', { name: '다이어리 꾸미기', exact: true });
  if (await designButton.isVisible()) await designButton.click();
  await page
    .getByRole('combobox', { name: '요소 추가', exact: true })
    .selectOption({ label: kindName });
}

export async function removeWidget(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: `${title} 삭제`, exact: true }).click();
}

export async function saveDiary(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^(변경 저장|저장하기)$/ }).click();
  await expect(page.getByRole('status')).toContainText('다이어리를 저장했어요');
  await page.getByRole('button', { name: '편집 닫기', exact: true }).click();
}

import { test, expect, type Locator, type Page } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';
import { cardIssuers, issuerSupport } from '../../domain/extraction/issuer-support';

const statusLabels = {
  real: '실제 자료로 확인',
  syntheticSample: '합성 샘플만 있음',
  unchecked: '확인 전',
} as const;

async function openImportSheet(page: Page): Promise<Locator> {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('카드사 상태 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`issuer-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  return page.getByRole('dialog');
}

/** The sheet's scroll height with the issuer status shown, and with it taken out of the page. */
async function scrollHeights(sheet: Locator): Promise<{ shown: number; removed: number }> {
  return sheet.evaluate(element => {
    const status = element.querySelector<HTMLElement>('.issuer-status');
    const shown = element.scrollHeight;
    if (!status) return { shown, removed: shown };
    status.style.display = 'none';
    const removed = element.scrollHeight;
    status.style.display = '';
    return { shown, removed };
  });
}

test('the import sheet shows every issuer with its evidence for the input path in use', async ({
  page,
}) => {
  const dialog = await openImportSheet(page);

  await dialog.getByText('카드사 확인 · 표', { exact: true }).click();
  const tableStatuses = dialog.getByRole('list', { name: '카드사별 확인 상태 · 표', exact: true });
  for (const issuer of cardIssuers) {
    const label = statusLabels[issuerSupport[issuer].table.status];
    await expect(
      tableStatuses.getByRole('listitem', { name: `${issuer} ${label}`, exact: true }),
    ).toBeVisible();
  }
  await expect(tableStatuses.getByRole('listitem')).toHaveCount(cardIssuers.length);

  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetic-statement.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('날짜,가맹점,금액\n2026-09-09,합성식당,5000'),
  });
  const fileStatuses = dialog.getByRole('list', { name: '카드사별 확인 상태 · 파일', exact: true });
  await expect(
    fileStatuses.getByRole('listitem', { name: 'BC 합성 샘플만 있음', exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole('img', { name: '실제 자료로 확인 0곳', exact: true }),
  ).toBeVisible();
  await expect(dialog).not.toContainText('지원');

  await dialog.getByText('카드사 확인 · 파일', { exact: true }).click();
  await expect(fileStatuses).toBeHidden();
  await dialog.getByText('카드사 확인 · 파일', { exact: true }).click();
  await expect(fileStatuses).toBeVisible();
  await dialog.getByLabel('카드 사용 원문', { exact: true }).focus();
  await expect(fileStatuses).toBeHidden();

  await dialog.getByRole('button', { name: '표 구조 확인', exact: true }).click();
  await expect(dialog.getByText(/^카드사 확인 · /)).toHaveCount(0);
});

test('Escape closes the issuer panel back to its summary, and the import sheet on the next press', async ({
  page,
}) => {
  const dialog = await openImportSheet(page);
  const summary = dialog.locator('.issuer-status summary');
  const tableStatuses = dialog.getByRole('list', { name: '카드사별 확인 상태 · 표', exact: true });

  await summary.click();
  await tableStatuses.getByRole('listitem').first().click();
  await expect(summary).not.toBeFocused();
  await page.keyboard.press('Escape');
  await expect(tableStatuses).toBeHidden();
  await expect(summary).toBeFocused();
  await expect(dialog).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test(`the issuer status adds no scrolling to the sheet at ${viewport.width}x${viewport.height}`, async ({
    page,
    hasTouch,
  }) => {
    await page.setViewportSize(viewport);
    const dialog = await openImportSheet(page);
    await expect(dialog.getByText('카드사 확인 · 표', { exact: true })).toBeVisible();

    const summaryBox = await dialog.locator('.issuer-status summary').boundingBox();
    const textBox = await dialog.getByLabel('카드 사용 원문', { exact: true }).boundingBox();
    expect(summaryBox && textBox && summaryBox.y + summaryBox.height <= textBox.y).toBe(true);

    const closed = await scrollHeights(dialog);
    expect(closed.shown).toBe(closed.removed);

    await dialog.getByText('카드사 확인 · 표', { exact: true }).click();
    await expect(dialog.getByRole('list', { name: '카드사별 확인 상태 · 표' })).toBeVisible();
    const open = await scrollHeights(dialog);
    expect(open.shown).toBe(open.removed);

    // With touch-sized targets the sheet already overflows at 1440x900 before this strip (Linux CI).
    if (viewport.width >= 1440 && !hasTouch) {
      const fits = await dialog.evaluate(element => element.scrollHeight <= element.clientHeight);
      expect(fits).toBe(true);
    }
  });
}

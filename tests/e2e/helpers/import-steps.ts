import { expect, type Locator, type Page } from '@playwright/test';

export const tableApprovalLabel =
  '선택·제외한 행, 이용금액, 날짜, 원화 및 거래 종류·할부개월을 확인했습니다.';

/** Moves the table review to its next step. */
export async function nextTableStep(page: Page): Promise<void> {
  await page.getByRole('button', { name: '다음', exact: true }).click();
}

/** On the table review's last step: names the card issuer and kind, then ticks the approval. */
export async function approveTableRows(
  page: Page,
  { issuer, kind = 'purchase' }: { issuer: string; kind?: 'purchase' | 'refund' },
): Promise<void> {
  await page.getByRole('textbox', { name: '이 표의 카드사', exact: true }).fill(issuer);
  await page
    .getByRole('combobox', { name: '선택한 행의 거래 종류', exact: true })
    .selectOption(kind);
  await page.getByLabel(tableApprovalLabel, { exact: true }).check();
}

/** Opens a compact preview row's fields, unless they are already open. */
export async function openPreviewRow(row: Locator): Promise<void> {
  const summary = row.locator('.draft-summary');
  if ((await summary.getAttribute('aria-expanded')) !== 'true') await summary.click();
  await expect(summary).toHaveAttribute('aria-expanded', 'true');
}

/** Opens every preview row's fields, once the preview has rendered its rows. */
export async function openPreviewRows(page: Page): Promise<void> {
  const rows = page.locator('.draft');
  await expect(rows.first()).toBeVisible();
  for (const row of await rows.all()) await openPreviewRow(row);
}

/** Opens the preview's tools that change every row at once. */
export async function openBulkTools(page: Page): Promise<void> {
  const tools = page.locator('details.bulk-tools');
  if ((await tools.getAttribute('open')) === null) await tools.locator('summary').click();
}

/** The import sheet shows its whole step without scrolling, inside the viewport. */
export async function expectDialogFits(page: Page, dialog: Locator): Promise<void> {
  const overflow = await dialog.evaluate(element => element.scrollHeight - element.clientHeight);
  expect(overflow).toBeLessThanOrEqual(1);
  const box = await dialog.boundingBox();
  if (!box) throw new Error('The import dialog has no box.');
  const viewport = page.viewportSize();
  if (!viewport) throw new Error('The page has no viewport.');
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
}

/** The control is on screen and a tap at its middle reaches it, not something drawn over it. */
export async function expectUncovered(control: Locator): Promise<void> {
  await expect(control).toBeInViewport({ ratio: 1 });
  const reached = await control.evaluate(element => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return hit !== null && element.contains(hit);
  });
  expect(reached).toBe(true);
}

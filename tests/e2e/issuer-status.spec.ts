import { test, expect, type Page } from '@playwright/test';
import { submitRegistration } from './helpers/registration';
import { cardIssuers, issuerSupport } from '../../domain/extraction/issuer-support';

const statusLabels = {
  real: '실제 자료로 확인',
  synthetic: '합성 자료로만 확인',
  unchecked: '확인 전',
} as const;

async function openImportSheet(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('이름', { exact: true }).fill('카드사 상태 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`issuer-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
}

test('the import sheet shows every issuer with its checked status for the input path in use', async ({
  page,
}) => {
  await openImportSheet(page);
  const dialog = page.getByRole('dialog');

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
    fileStatuses.getByRole('listitem', { name: 'BC 합성 자료로만 확인', exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole('img', { name: '실제 자료로 확인 0곳', exact: true }),
  ).toBeVisible();

  await expect(dialog).not.toContainText('지원');
});

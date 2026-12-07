import { test, expect } from '@playwright/test';
import { submitRegistration, showSignUp } from './helpers/registration';

test('invalid encoding preserves editable source and a BOM UTF16 file recovers exactly', async ({
  page,
}) => {
  await page.goto('/');
  await showSignUp(page);
  await page.getByLabel('이름', { exact: true }).fill('파일 인코딩 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`encoding-${crypto.randomUUID()}@example.test`);

  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await submitRegistration(page);

  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

  const source = page.getByLabel('카드 사용 원문');
  await source.fill('기존 편집 원문');

  await page.locator('input[type=file]').setInputFiles({
    name: 'invalid.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from([0xc3, 0x28]),
  });
  await expect(page.getByRole('alert')).toContainText('파일의 문자 인코딩을 읽을 수 없어요');

  await expect(source).toHaveValue('기존 편집 원문');
  await expect(source).toBeEditable();

  const text = '가맹점,금액,카드사\r\n"한글, 카페","5,000원",삼성카드';

  await page.locator('input[type=file]').setInputFiles({
    name: 'utf16.csv',
    mimeType: 'text/csv',
    buffer: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]),
  });

  await expect(source).toHaveValue(text.replaceAll('\r\n', '\n'));
  await expect(page.getByRole('alert')).toHaveCount(0);
});

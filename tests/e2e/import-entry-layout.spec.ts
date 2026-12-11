import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { registerSyntheticAccount, type SyntheticAccount } from './helpers/ledger-accounts';
import { rememberedSessionOwner } from './helpers/remembered-session';
import { expectDialogFits } from './helpers/import-steps';
import { extractedRow, routeJevExtraction } from './helpers/jev-extraction';

const viewports = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet landscape', width: 1024, height: 768 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

async function openImport(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('카드 사용 원문', { exact: true })).toBeVisible();
  return dialog;
}

/** The control is on screen and a tap at its middle reaches it, not something drawn over it. */
async function expectUncovered(control: Locator): Promise<void> {
  await expect(control).toBeInViewport({ ratio: 1 });
  const reached = await control.evaluate(element => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return hit !== null && element.contains(hit);
  });
  expect(reached).toBe(true);
}

const test = base.extend<{ account: SyntheticAccount }>({
  account: [
    async ({ page }, use) => {
      const account = await registerSyntheticAccount(page.request, '입구시험');
      await page.goto('/');
      await expect(page.locator('.app')).toBeVisible();
      await use(account);
    },
    { auto: true },
  ],
});

for (const viewport of viewports) {
  test(`the import entry fits without scrolling on ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const dialog = await openImport(page);
    await expectDialogFits(page, dialog);

    await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();
    await expect(dialog.getByLabel('어디에서', { exact: true })).toBeVisible();
    await expectDialogFits(page, dialog);
    await expect(dialog.getByRole('button', { name: '기록 저장', exact: true })).toBeInViewport();
  });
}

test('in phone landscape the paste box, file picker and read action fit the sheet', async ({
  page,
}, testInfo) => {
  await routeJevExtraction(page, () => ({
    status: 200,
    transactions: [
      extractedRow({
        issuer: '시험카드',
        merchant: '가로 카페',
        amount: 4500,
        amountText: '4,500원',
        date: '2026-12-04',
        time: '08:05',
      }),
    ],
  }));
  await page.setViewportSize({ width: 844, height: 390 });
  const dialog = await openImport(page);
  await dialog
    .getByLabel('카드 사용 원문', { exact: true })
    .fill('시험카드 승인 4,500원 2026-12-04 08:05 가로 카페');
  await dialog.getByRole('button', { name: '내역 읽기', exact: true }).click();
  await expect(dialog.locator('.draft')).toHaveCount(1);
  await dialog.getByRole('button', { name: '이전', exact: true }).click();

  await expectDialogFits(page, dialog);
  await expectUncovered(dialog.getByLabel('카드 사용 원문', { exact: true }));
  await expectUncovered(dialog.getByLabel('내역 파일', { exact: true }));
  for (const action of ['표 구조 확인', '읽은 내역 1건 보기', '내역 읽기'])
    await expectUncovered(dialog.getByRole('button', { name: action, exact: true }));
  await page.screenshot({ path: testInfo.outputPath('entry-landscape.png') });
});

test('phone landscape leaves the manual form as it was: its save button fills the footer', async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 390 });
  const dialog = await openImport(page);
  await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();
  const save = dialog.getByRole('button', { name: '기록 저장', exact: true });
  await save.scrollIntoViewIfNeeded();
  const saveBox = await save.boundingBox();
  const footerBox = await dialog.locator('.import-actions').boundingBox();
  if (!saveBox || !footerBox) throw new Error('The manual footer or its save button has no box.');
  expect(saveBox.width).toBeGreaterThan(footerBox.width / 2);
});

test('the phone dialog takes the whole screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = await openImport(page);
  const box = await dialog.boundingBox();
  expect(box).toEqual({ x: 0, y: 0, width: 390, height: 844 });
});

test('the import sheet explains no Jev mechanism; the privacy policy carries it', async ({
  page,
}) => {
  const dialog = await openImport(page);

  await expect(
    dialog.locator('.disclosure', { hasNotText: '이 기기에 7일간 암호화 보관해요' }),
  ).toHaveCount(0);
  await expect(dialog.getByText(/Speely 서버|Jev로 보내|Jev API/)).toHaveCount(0);
});

test('the read action says why it waits and stays reachable', async ({ page }) => {
  const dialog = await openImport(page);
  const read = dialog.getByRole('button', { name: '내역 읽기', exact: true });

  await expect(read).toHaveAttribute('aria-disabled', 'true');
  await expect(read).toHaveAccessibleDescription('원문을 붙여넣거나 파일을 고르세요');
  await read.focus();
  await expect(read).toBeFocused();

  await dialog
    .getByLabel('카드 사용 원문', { exact: true })
    .fill('시험카드 승인 4,500원 시험 카페');
  await expect(read).not.toHaveAttribute('aria-disabled', 'true');
  await expect(dialog.getByText('원문을 붙여넣거나 파일을 고르세요')).toHaveCount(0);
});

test('manual entry asks for the required fields first, the rest under 더 보기', async ({
  page,
}) => {
  const dialog = await openImport(page);
  await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();

  for (const label of ['어디에서', '금액', '날짜', '카드·결제 수단'])
    await expect(dialog.getByLabel(label, { exact: true })).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: '카테고리', exact: true })).toBeVisible();
  const kind = dialog.getByRole('combobox', { name: '거래 종류', exact: true });
  for (const label of ['시간', '할부 개월 (일시불은 1)'])
    await expect(dialog.getByLabel(label, { exact: true })).toBeHidden();
  await expect(kind).toBeHidden();

  await dialog.getByText('더 보기', { exact: true }).click();
  await expect(kind).toBeVisible();
});

test('the manual amount is shown in won and saved as the exact integer', async ({ page }) => {
  const dialog = await openImport(page);
  await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();
  const amount = dialog.getByLabel('금액', { exact: true });

  await amount.fill('1234567');
  await expect(amount).toHaveValue('1234567');
  await amount.blur();
  await expect(amount).toHaveValue('1,234,567');
  await dialog.getByLabel('어디에서', { exact: true }).fill('원 단위 상점');
  await dialog.getByLabel('카드·결제 수단', { exact: true }).fill('시험카드');
  const saved = page.waitForResponse(
    response => response.request().method() === 'POST' && response.url().endsWith('/transactions'),
  );
  await dialog.getByRole('button', { name: '기록 저장', exact: true }).click();
  const request = (await saved).request();
  expect(request.postDataJSON().transactions[0].amount).toBe(1_234_567);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('an offline entry wears an offline chip and says the save waits for the connection', async ({
  page,
  account,
}) => {
  await expect.poll(() => rememberedSessionOwner(page)).toBe(account.userId);
  await page.route('**/api/**', route => route.abort('internetdisconnected'));
  await page.reload();
  await page.getByRole('button', { name: '오프라인으로 소비 기록', exact: true }).click();
  const dialog = page.getByRole('dialog');

  await expect(dialog.getByText('오프라인', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();
  await expect(dialog.getByText('기기에 보관했다가 연결되면 보내요')).toBeVisible();
  await expectDialogFits(page, dialog);
});

test('더 보기 reopens itself when the form returns with another card owner chosen', async ({
  page,
}) => {
  const dialog = await openImport(page);
  await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();
  await dialog.getByText('더 보기', { exact: true }).click();
  await dialog.getByRole('combobox', { name: '카드 소유자', exact: true }).selectOption('');

  await dialog.getByRole('button', { name: '붙여넣기 · 파일', exact: true }).click();
  await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();
  await expect(dialog.getByRole('combobox', { name: '카드 소유자', exact: true })).toBeVisible();
});

test('an amount past the largest one points at 금액 before anything is sent', async ({ page }) => {
  const dialog = await openImport(page);
  await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();
  const amount = dialog.getByLabel('금액', { exact: true });
  await amount.fill('1500000000');
  await amount.blur();
  await expect(amount).toHaveValue('1,500,000,000');

  const message = await amount.evaluate(input =>
    input instanceof HTMLInputElement ? input.validationMessage : '',
  );
  expect(message).toBe('금액은 1,000,000,000원까지 입력할 수 있어요.');

  await dialog.getByRole('button', { name: '붙여넣기 · 파일', exact: true }).click();
  await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();
  await expect(amount).toHaveValue('1,500,000,000');
  await expect
    .poll(() =>
      amount.evaluate(input => (input instanceof HTMLInputElement ? input.validationMessage : '')),
    )
    .toBe('금액은 1,000,000,000원까지 입력할 수 있어요.');
});

test('a pasted amount is never rescaled: zeros after a point are dropped, a sign is refused', async ({
  page,
}) => {
  const dialog = await openImport(page);
  await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();
  const amount = dialog.getByLabel('금액', { exact: true });
  const validation = () =>
    amount.evaluate(input => (input instanceof HTMLInputElement ? input.validationMessage : ''));

  await amount.fill('-5,000');
  await expect.poll(validation).toContain('빼기 기호');
  await amount.fill('4,500.50');
  await expect.poll(validation).toBe('금액은 원 단위 정수로 입력해 주세요.');

  await amount.fill('4,500.00');
  await expect.poll(validation).toBe('');
  await dialog.getByLabel('어디에서', { exact: true }).fill('소수점 상점');
  await dialog.getByLabel('카드·결제 수단', { exact: true }).fill('시험카드');
  const saved = page.waitForResponse(
    response => response.request().method() === 'POST' && response.url().endsWith('/transactions'),
  );
  await dialog.getByRole('button', { name: '기록 저장', exact: true }).click();
  expect((await saved).request().postDataJSON().transactions[0].amount).toBe(4500);
});

test('an invalid field under 더 보기 opens it and takes focus instead of sending', async ({
  page,
}) => {
  const posts: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/transactions'))
      posts.push(request.url());
  });
  const dialog = await openImport(page);
  await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();
  await dialog.getByLabel('어디에서', { exact: true }).fill('할부 확인 상점');
  await dialog.getByLabel('카드·결제 수단', { exact: true }).fill('시험카드');
  await dialog.getByLabel('금액', { exact: true }).fill('3000');
  const more = dialog.locator('details.more-fields');
  const installments = dialog.getByLabel('할부 개월 (일시불은 1)', { exact: true });
  await more.locator('summary').click();
  await installments.fill('0');
  await more.locator('summary').click();
  await expect(installments).toBeHidden();

  await dialog.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(more).toHaveAttribute('open', '');
  await expect(installments).toBeFocused();
  expect(posts).toEqual([]);
});

test('the amount keeps what was typed while focused and groups it once focus leaves', async ({
  page,
}) => {
  const dialog = await openImport(page);
  await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();
  const amount = dialog.getByLabel('금액', { exact: true });

  await amount.pressSequentially('1234567');
  await expect(amount).toHaveValue('1234567');
  await amount.blur();
  await expect(amount).toHaveValue('1,234,567');
  await amount.focus();
  await expect(amount).toHaveValue('1,234,567');
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await expect(amount).toHaveValue('1,234,56');
  await expect
    .poll(() =>
      amount.evaluate(input => (input instanceof HTMLInputElement ? input.validationMessage : '')),
    )
    .toBe('금액은 12,345 또는 12345처럼 원 단위 숫자로 입력해 주세요.');
  await amount.blur();
  await expect(amount).toHaveValue('1,234,56');
});

test('a pasted amount saves as pasted; a wholesale replace that reads ambiguously is refused', async ({
  page,
}) => {
  const posts: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/transactions'))
      posts.push(request.url());
  });
  const dialog = await openImport(page);
  await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();
  const amount = dialog.getByLabel('금액', { exact: true });
  const validation = () =>
    amount.evaluate(input => (input instanceof HTMLInputElement ? input.validationMessage : ''));
  await dialog.getByLabel('어디에서', { exact: true }).fill('붙여넣기 상점');
  await dialog.getByLabel('카드·결제 수단', { exact: true }).fill('시험카드');

  await amount.fill('1,234');
  await amount.blur();
  await amount.fill('123,45');
  await expect(amount).toHaveValue('123,45');
  await expect.poll(validation).toBe('금액은 12,345 또는 12345처럼 원 단위 숫자로 입력해 주세요.');
  await dialog.getByRole('button', { name: '기록 저장', exact: true }).click();
  await expect(amount).toBeFocused();
  await expect(amount).toHaveValue('123,45');
  expect(posts).toEqual([]);

  await amount.fill('');
  await page.keyboard.insertText('8,800');
  await expect(amount).toHaveValue('8,800');
  const saved = page.waitForResponse(
    response => response.request().method() === 'POST' && response.url().endsWith('/transactions'),
  );
  await dialog.getByRole('button', { name: '기록 저장', exact: true }).click();
  expect((await saved).request().postDataJSON().transactions[0].amount).toBe(8800);
});

test('a European-style amount is refused, not read at another scale', async ({ page }) => {
  const dialog = await openImport(page);
  await dialog.getByRole('button', { name: '직접 기록', exact: true }).click();
  const amount = dialog.getByLabel('금액', { exact: true });
  const validation = () =>
    amount.evaluate(input => (input instanceof HTMLInputElement ? input.validationMessage : ''));

  for (const typed of ['5.000', '4 500,00', '12,34']) {
    await amount.fill(typed);
    await expect(amount).toHaveValue(typed);
    await expect
      .poll(validation)
      .toBe('금액은 12,345 또는 12345처럼 원 단위 숫자로 입력해 주세요.');
  }
});

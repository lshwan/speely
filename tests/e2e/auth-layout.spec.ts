import { test, expect, type Page } from '@playwright/test';

const viewports = [
  { name: 'phone', width: 390, height: 844, split: false },
  { name: 'tablet landscape', width: 1024, height: 768, split: true },
  { name: 'desktop', width: 1440, height: 900, split: true },
] as const;

async function expectNoPageScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    vertical: document.documentElement.scrollHeight - window.innerHeight,
    horizontal: document.documentElement.scrollWidth - window.innerWidth,
  }));
  expect(overflow).toEqual({ vertical: 0, horizontal: 0 });
}

function modeTab(page: Page, name: '로그인' | '가입') {
  return page.getByRole('tab', { name, exact: true });
}

for (const viewport of viewports) {
  test(`the signed-out screens fit one ${viewport.name} screen beside the leaf panel`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/');

    await expect(modeTab(page, '로그인')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { name: '다시 만나 반가워요' })).toBeVisible();
    await expect(page.getByText('숫자 너머')).toHaveCount(0);
    await expect(page.getByText('PRIVATE BETA')).toHaveCount(0);

    const brand = await page.locator('.auth-brand').boundingBox();
    const form = await page.locator('.auth-form').boundingBox();
    expect(brand).not.toBeNull();
    expect(form).not.toBeNull();
    if (brand === null || form === null) return;
    if (viewport.split) {
      expect(brand).toMatchObject({ x: 0, y: 0, height: viewport.height });
      expect(brand.width).toBeCloseTo(viewport.width / 2, 0);
      expect(form.x).toBeGreaterThanOrEqual(viewport.width / 2);
    } else {
      expect(brand.y + brand.height).toBeLessThanOrEqual(form.y);
    }
    await expectNoPageScroll(page);

    await modeTab(page, '가입').click();
    await expect(page.getByRole('heading', { name: '우리의 첫 페이지' })).toBeVisible();
    await expectNoPageScroll(page);

    await page.getByRole('button', { name: '내 가계부 만들기', exact: true }).click();
    await expect(page.getByLabel('이름', { exact: true })).toBeFocused();
    await expectNoPageScroll(page);

    await modeTab(page, '로그인').click();
    await page.getByRole('button', { name: '비밀번호를 잊으셨나요?', exact: true }).click();
    await expect(page.getByRole('heading', { name: '비밀번호 찾기' })).toBeVisible();
    expect(await page.locator('.auth-brand').boundingBox()).toEqual(brand);
    await expectNoPageScroll(page);
  });
}

test('sign-in checks its fields in Korean next to each field without sending them', async ({
  page,
}) => {
  let signIns = 0;
  await page.route('**/api/auth/login', async route => {
    signIns++;
    await route.continue();
  });
  await page.goto('/');
  const email = page.getByLabel('이메일', { exact: true });
  const password = page.getByLabel('비밀번호', { exact: true });
  const submit = page.locator('.auth-form form').getByRole('button', { name: '로그인' });

  await submit.click();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(email).toHaveAccessibleDescription('이메일을 입력하세요.');
  await expect(email).toBeFocused();
  await expect(password).toHaveAccessibleDescription('비밀번호를 입력하세요.');

  await email.fill('not-an-email');
  await expect(email).not.toHaveAttribute('aria-invalid', 'true');
  await password.fill('short');
  await submit.click();
  await expect(email).toHaveAccessibleDescription('이메일 주소 형식을 확인하세요.');
  await expect(password).toHaveAccessibleDescription('비밀번호는 12자 이상이에요.');
  expect(signIns).toBe(0);
});

test('sign-up asks for the categorization agreement in Korean before sending', async ({ page }) => {
  let registrations = 0;
  await page.route('**/api/auth/register', async route => {
    registrations++;
    await route.continue();
  });
  await page.goto('/');
  await modeTab(page, '가입').click();
  await page.getByLabel('이름', { exact: true }).fill('동의 시험');
  await page
    .getByLabel('이메일', { exact: true })
    .fill(`agreement-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('비밀번호', { exact: true }).fill('test-password-123!');
  await page.getByRole('button', { name: '내 가계부 만들기', exact: true }).click();

  const agreement = page.getByRole('checkbox');
  await expect(agreement).toHaveAccessibleDescription('동의해야 가입할 수 있어요.');
  await expect(agreement).toBeFocused();
  expect(registrations).toBe(0);
});

test('the mode switch moves with the arrow keys, as a tab list', async ({ page }) => {
  await page.goto('/');
  await modeTab(page, '로그인').focus();
  await page.keyboard.press('ArrowRight');
  await expect(modeTab(page, '가입')).toBeFocused();
  await expect(modeTab(page, '가입')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: '우리의 첫 페이지' })).toBeVisible();
  await page.keyboard.press('Home');
  await expect(modeTab(page, '로그인')).toBeFocused();
  await expect(page.getByRole('heading', { name: '다시 만나 반가워요' })).toBeVisible();
});

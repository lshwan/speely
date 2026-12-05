import {
  agreeToCategorySuggestions,
  waitForRegistrationRetry,
  submitRegistration,
} from './helpers/registration';
import { test, expect } from '@playwright/test';

for (const committed of [true, false])
  test(`uncertain registration ${committed ? 'committed' : 'never sent'} preserves credentials for explicit login recovery`, async ({
    page,
    context,
  }) => {
    await page.goto('/');

    const email = `signup-loss-${crypto.randomUUID()}@example.test`,
      password = 'test-password-123!';

    await page.getByLabel('이름', { exact: true }).fill('가입 응답 시험');
    await page.getByLabel('이메일', { exact: true }).fill(email);
    await page.getByLabel('비밀번호', { exact: true }).fill(password);
    await agreeToCategorySuggestions(page);

    let writes = 0;
    let initialThrottle = committed;

    await page.route('**/api/auth/register', async route => {
      // Exercise the promptly returned 429 before the real commit/response-loss fault.
      if (initialThrottle) {
        initialThrottle = false;

        await route.fulfill({
          status: 429,
          headers: { 'retry-after': '0' },
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Synthetic registration throttle' }),
        });

        return;
      }

      if (committed) {
        const response = await route.fetch();

        if (response.status() === 429) {
          await route.fulfill({ response });
          return;
        }

        expect(response.status()).toBe(200);
        await context.clearCookies();
      }

      writes++;
      await route.abort('failed');
    });

    // Return a real 429 promptly, then retry from the UI. Holding route.fetch for
    // Retry-After would outlast the app's write timeout and change the tested fault.
    let faultObserved = false;

    for (let attempt = 0; attempt < 3; attempt++) {
      const requested = page.waitForRequest(
        request => request.url().endsWith('/api/auth/register') && request.method() === 'POST',
      );
      await page.getByRole('button', { name: '내 가계부 만들기', exact: true }).click();
      const response = await (await requested).response();

      if (!response) {
        faultObserved = true;
        break;
      }

      await waitForRegistrationRetry(response);
    }

    expect(faultObserved).toBe(true);
    await expect(page.getByRole('status')).toContainText('가입이 완료되었을 수 있어요');

    if (committed)
      await page.screenshot({
        path: `reports/registration-response-${test.info().project.name}.png`,
        fullPage: true,
      });

    expect((await page.request.get('/api/me')).status()).toBe(401);
    await page.getByRole('button', { name: '입력한 계정으로 로그인하기', exact: true }).click();
    await expect(page.getByLabel('이메일', { exact: true })).toHaveValue(email);
    await expect(page.getByLabel('비밀번호', { exact: true })).toHaveValue(password);
    const received = page.waitForResponse(login => login.url().endsWith('/api/auth/login'));
    await page.getByRole('button', { name: '로그인', exact: true }).click();
    expect((await received).status()).toBe(committed ? 200 : 401);

    if (committed) {
      await expect(page.locator('.big-money')).toHaveText('0원');

      const me = await (await page.request.get('/api/me')).json();
      expect(me.groups).toHaveLength(1);
    } else {
      await expect(page.getByRole('alert')).toContainText('이메일 또는 비밀번호');
      await page.getByRole('button', { name: '처음인가요? 계정 만들기' }).click();
      await page.getByLabel('이름', { exact: true }).fill('가입 응답 시험');
      await page.unroute('**/api/auth/register');
      await submitRegistration(page);
      await expect(page.locator('.big-money')).toHaveText('0원');
    }

    expect(writes).toBe(1);

    await page.reload();
    await expect(page.locator('.big-money')).toHaveText('0원');
  });

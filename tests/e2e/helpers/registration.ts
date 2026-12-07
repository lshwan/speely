import { test, expect, type Page } from '@playwright/test';
import { waitForGlobalBudget } from './route-budget';
import { categoryAgreement } from '../../../domain/jev-category';

// Synthetic accounts share one test-server IP. Do not disable server limits.
type RegistrationResponse = { status(): number; headers(): Record<string, string> };

export async function registerWithRetry<SignupResponse extends RegistrationResponse>(
  send: () => Promise<SignupResponse>,
): Promise<SignupResponse> {
  // Each scenario signs up first; start it with enough of its slot's request budget.
  await waitForGlobalBudget();

  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await send();

    if (response.status() !== 429) {
      expect(response.status()).toBe(200);
      return response;
    }

    await waitForRegistrationRetry(response);
  }

  throw new Error('Synthetic registration rate limit did not clear');
}

/** Switches the signed-out form to 가입; a visitor lands on 로그인. */
export async function showSignUp(page: Page): Promise<void> {
  await page.getByRole('tab', { name: '가입', exact: true }).click();
}

/** Ticks the sign-up form's required categorization agreement. */
export async function agreeToCategorySuggestions(page: Page): Promise<void> {
  await page.getByRole('checkbox', { name: categoryAgreement, exact: true }).check();
}

export async function submitRegistration(page: Page) {
  await agreeToCategorySuggestions(page);
  await registerWithRetry(async () => {
    const received = page.waitForResponse(
      response =>
        response.url().endsWith('/api/auth/register') && response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: '내 가계부 만들기', exact: true }).click();
    return received;
  });
}

export async function waitForRegistrationRetry(response: RegistrationResponse) {
  expect(response.status()).toBe(429);

  const header = response.headers()['retry-after'];
  const seconds = Number(header);

  if (!header || !Number.isFinite(seconds) || seconds < 0 || seconds > 60)
    throw new Error('Unexpected registration retry header');
  test.info().setTimeout(test.info().timeout + (seconds + 1) * 1000);
  console.log(`Registration throttled; honoring Retry-After ${seconds}s`);
  await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
}

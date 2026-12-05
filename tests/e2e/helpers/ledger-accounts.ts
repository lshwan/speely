import { categoryConsentVersion } from '../../../domain/jev-category';
import {
  test,
  expect,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import { z } from 'zod';
import {
  accountSummarySchema,
  memberSchema,
  type TransactionInput,
} from '../../../domain/contracts';
import { e2eOrigin } from './e2e-servers';
import { registerWithRetry } from './registration';
import { seoulToday } from './ledger-views';

export const syntheticPassword = 'test-password-123!';

/** Scenarios with a second browser context open several pages on one server slot and check every view after each step. */
export const multiContextTimeoutMs = 150000;

export type SyntheticAccount = {
  userId: string;
  name: string;
  email: string;
  csrf: string;
  personalGroupId: string;
};

const registrationSchema = z.object({ csrf: z.string(), user: memberSchema });

const importResultSchema = z.array(
  z.object({
    transaction: z.object({ id: z.string(), revision: z.number() }).passthrough(),
    duplicate: z.boolean(),
  }),
);

export type SeededTransaction = z.infer<typeof importResultSchema>[number]['transaction'];

/** What a test states about a seeded row; everything else takes an import's defaults for today. */
export type SeedRow = Pick<TransactionInput, 'merchant' | 'amount'> & Partial<TransactionInput>;

function writeHeaders(account: Pick<SyntheticAccount, 'csrf'>) {
  return { origin: e2eOrigin(), 'x-csrf-token': account.csrf };
}

/** `never-agreed` stands for an account made before sign-up asked for the categorization agreement. */
export type CategoryAgreement = 'agreed-at-sign-up' | 'never-agreed';

export async function registerSyntheticAccount(
  request: APIRequestContext,
  name: string,
  categoryAgreement: CategoryAgreement = 'agreed-at-sign-up',
): Promise<SyntheticAccount> {
  const email = `ledger-${crypto.randomUUID()}@example.test`;
  const categoryConsent =
    categoryAgreement === 'agreed-at-sign-up' ? categoryConsentVersion : undefined;
  const response = await registerWithRetry(() =>
    request.post(`${e2eOrigin()}/api/auth/register`, {
      headers: { origin: e2eOrigin() },
      data: { name, email, password: syntheticPassword, categoryConsent },
    }),
  );
  const registration = registrationSchema.parse(await response.json());
  const summary = accountSummarySchema.parse(
    await (await request.get(`${e2eOrigin()}/api/me`)).json(),
  );
  const personalGroup = summary.groups.find(group => group.ownerId === registration.user.id);
  if (!personalGroup) throw new Error('A new account has no personal ledger');

  return {
    userId: registration.user.id,
    name,
    email,
    csrf: registration.csrf,
    personalGroupId: personalGroup.id,
  };
}

/** Signs the same account in from another browser context, as a second device would. */
export async function signInAgain(
  request: APIRequestContext,
  account: SyntheticAccount,
): Promise<SyntheticAccount> {
  const response = await request.post(`${e2eOrigin()}/api/auth/login`, {
    headers: { origin: e2eOrigin() },
    data: { email: account.email, password: syntheticPassword },
  });
  expect(response.status()).toBe(200);
  return { ...account, csrf: z.object({ csrf: z.string() }).parse(await response.json()).csrf };
}

export async function joinLedger(
  owner: { request: APIRequestContext; account: SyntheticAccount },
  member: { request: APIRequestContext; account: SyntheticAccount },
  groupId: string,
): Promise<void> {
  const invite = await owner.request.post(`${e2eOrigin()}/api/groups/${groupId}/invites`, {
    headers: writeHeaders(owner.account),
  });
  expect(invite.status()).toBe(200);
  const { token } = z.object({ token: z.string() }).parse(await invite.json());
  expect(
    (
      await member.request.post(`${e2eOrigin()}/api/invites/join`, {
        headers: writeHeaders(member.account),
        data: { token },
      })
    ).status(),
  ).toBe(200);
}

/** Writes rows the way an import does: suggested, from pasted text, dated today in Seoul unless stated. */
export async function seedTransactions(
  request: APIRequestContext,
  {
    writer,
    groupId,
    rows,
  }: { writer: Pick<SyntheticAccount, 'csrf'>; groupId: string; rows: ReadonlyArray<SeedRow> },
): Promise<SeededTransaction[]> {
  const transactions = rows.map(row => ({
    clientId: crypto.randomUUID(),
    issuer: '시험카드',
    currency: 'KRW',
    date: seoulToday(),
    time: '12:00',
    kind: 'purchase',
    installments: 1,
    category: '기타',
    classification: 'suggested',
    source: 'paste',
    sourceKey: null,
    refundOf: null,
    payerId: null,
    consumerId: null,
    groupCategoryId: null,
    ...row,
  }));

  const response = await request.post(`${e2eOrigin()}/api/groups/${groupId}/transactions`, {
    headers: writeHeaders(writer),
    data: { transactions },
  });
  expect(response.status()).toBe(200);
  return importResultSchema.parse(await response.json()).map(result => result.transaction);
}

/** A second browser with the running project's device, so its layout matches the first page's. */
export async function newProjectContext(browser: Browser): Promise<BrowserContext> {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = test.info().project.use;
  return browser.newContext({
    baseURL: e2eOrigin(),
    viewport,
    userAgent,
    deviceScaleFactor,
    isMobile,
    hasTouch,
  });
}

/** Marks the document once the unavailable-ledger screen has rendered, however briefly; the locator matches if it ever did. */
export async function recordUnavailableLedgerScreens(page: Page): Promise<Locator> {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector('.ledger-unavailable'))
        document.documentElement.dataset.ledgerUnavailableShown = 'true';
    }).observe(document, { childList: true, subtree: true });
  });
  return page.locator('html[data-ledger-unavailable-shown]');
}

/** Waits for the ledger to render; a load the server refused (e.g. a spent rate limit) fails now, not at the test timeout. */
export async function waitForLedger(page: Page): Promise<void> {
  // The first page a server slot serves waits on Vite's start-up compile, so this has no short timeout.
  await page.locator('.app, .ledger-unavailable').first().waitFor();
  const unavailable = page.locator('.ledger-unavailable');
  if (await unavailable.isVisible())
    throw new Error(`The ledger did not load: ${await unavailable.innerText()}`);
}

export async function openLedger(page: Page, groupId: string): Promise<void> {
  await page.goto('/');
  await waitForLedger(page);
  await selectLedger(page, groupId);
}

export async function reloadLedger(page: Page): Promise<void> {
  await page.reload();
  await waitForLedger(page);
}

export async function selectLedger(page: Page, groupId: string): Promise<void> {
  const selector = page
    .getByRole('combobox', { name: /^(모바일 )?가계부 선택$/ })
    .filter({ visible: true })
    .first();
  if ((await selector.inputValue()) !== groupId) await selector.selectOption(groupId);
  await expect(selector).toHaveValue(groupId);
  await expect(
    page.getByRole('button', { name: '소비 가져오기', exact: true }).first(),
  ).toBeVisible();
}

const sharedCategorySchema = z.object({ id: z.string() });

/** Adds a shared category as the settings panel does, and returns its id. */
export async function createSharedCategory(
  request: APIRequestContext,
  {
    writer,
    groupId,
    name,
    baseCategory,
  }: {
    writer: Pick<SyntheticAccount, 'csrf'>;
    groupId: string;
    name: string;
    baseCategory: TransactionInput['category'];
  },
): Promise<string> {
  const response = await request.post(`${e2eOrigin()}/api/groups/${groupId}/categories`, {
    headers: writeHeaders(writer),
    data: { name, baseCategory },
  });
  expect(response.status()).toBe(200);
  return sharedCategorySchema.parse(await response.json()).id;
}

export async function leaveLedger(
  request: APIRequestContext,
  account: SyntheticAccount,
  groupId: string,
): Promise<void> {
  expect(
    (
      await request.post(`${e2eOrigin()}/api/groups/${groupId}/leave`, {
        headers: writeHeaders(account),
      })
    ).status(),
  ).toBe(200);
}

/** Deletes an account that owns no shared ledger, as the settings panel does. */
export async function deleteAccount(
  request: APIRequestContext,
  account: SyntheticAccount,
): Promise<void> {
  const response = await request.post(`${e2eOrigin()}/api/account/delete`, {
    headers: writeHeaders(account),
    data: { currentPassword: syntheticPassword, confirmation: '계정과 데이터 삭제' },
  });
  expect(response.status()).toBe(200);
}

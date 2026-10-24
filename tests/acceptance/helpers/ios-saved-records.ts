import { expect, request } from '@playwright/test';
import { z } from 'zod';
import type { SyntheticAccount } from '../../device/helpers/account-screens';
import type { ApiSession } from './account-api';
import { tracedApi, type TracedOrigin } from './case-traces';
import { respectingRateLimit } from './synthetic-accounts';

// What an iOS case left on the deployment, read back through the API as the account's own client would.

const savedTransactionSchema = z.looseObject({
  id: z.string(),
  ownerId: z.string(),
  merchant: z.string(),
  amount: z.number(),
  kind: z.string(),
  source: z.string(),
  category: z.string(),
  classification: z.string(),
  groupCategoryId: z.string().nullish(),
  refundOf: z.string().nullable(),
  payerId: z.string().nullish(),
  consumerId: z.string().nullish(),
});

export type SavedTransaction = z.infer<typeof savedTransactionSchema>;

/** The transactions in the account's own ledger. */
export async function savedTransactions(session: ApiSession): Promise<SavedTransaction[]> {
  const response = await session.context.get(`/api/groups/${session.personalGroupId}/transactions`);
  expect(response.status()).toBe(200);
  return z.array(savedTransactionSchema).parse(await response.json());
}

/** `merchant:amount` per transaction, sorted, so a missing, extra or changed row shows in one comparison. */
export function merchantAmounts(transactions: readonly SavedTransaction[]): string[] {
  return transactions
    .map(transaction => `${transaction.merchant}:${transaction.amount}`)
    .toSorted((left, right) => left.localeCompare(right));
}

const groupCategorySchema = z.object({
  id: z.string(),
  name: z.string(),
  baseCategory: z.string(),
  archived: z.boolean(),
  revision: z.number(),
});

export type SavedGroupCategory = z.infer<typeof groupCategorySchema>;

export async function savedGroupCategories(session: ApiSession): Promise<SavedGroupCategory[]> {
  const response = await session.context.get(`/api/groups/${session.personalGroupId}/categories`);
  expect(response.status()).toBe(200);
  return z.array(groupCategorySchema).parse(await response.json());
}

const signedInSchema = z.object({ user: z.object({ id: z.uuid() }) });

/** The deployment's answer to a sign-in with this password: 200 signed in, 401 refused; its trace is kept. */
export async function signInStatus(
  { origin, traces }: TracedOrigin,
  { email, password }: Pick<SyntheticAccount, 'email' | 'password'>,
): Promise<number> {
  const context = tracedApi(await request.newContext({ baseURL: origin }), traces);
  try {
    const response = await respectingRateLimit(() =>
      context.post('/api/auth/login', { headers: { origin }, data: { email, password } }),
    );
    if (response.status() === 200)
      traces.recordAccountId(signedInSchema.parse(await response.json()).user.id);
    return response.status();
  } finally {
    await context.dispose();
  }
}

const inviteSchema = z.object({ token: z.string() });

/** The partner joins the owner's own ledger through a real invite, as the sharing screen does. */
export async function joinOwnersLedger(owner: ApiSession, partner: ApiSession): Promise<void> {
  const invite = await owner.context.post(`/api/groups/${owner.personalGroupId}/invites`, {
    headers: owner.writeHeaders,
    data: {},
  });
  expect(invite.status()).toBe(200);
  const { token } = inviteSchema.parse(await invite.json());
  const joined = await partner.context.post('/api/invites/join', {
    headers: partner.writeHeaders,
    data: { token },
  });
  expect(joined.status()).toBe(200);
}
